import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Input, Modal, Progress, message } from 'antd';
import { ImagePlus, Upload, X } from 'lucide-react';
import useCommonStore from '../stores/common';
import { TemperatureUnit } from '../types';
import { PreparedThermalImage, prepareThermalImage, uploadThermalImages } from '../services/thermalImageUpload';
import { FlirFileError } from '../utils/flirJpeg';
import { celsiusToFahrenheit } from '../utils/helpers';
import { IR_ARRAY_HEIGHT, IR_ARRAY_WIDTH } from '../utils/constants';
import { DAT_MAX_CELSIUS } from '../utils/photoGrid';
import { MAX_UPLOAD_PHOTOS, inCaptureOrder } from '../utils/uploadedPhotoSet';

/*
 * "Upload Thermal Images": pictures saved by any FLIR camera (radiometric JPEG), read in the browser and
 * put up as one photo set (services/thermalImageUpload.ts). The button for a toolbar, with its dialog.
 */

interface Item {
  key: string;
  fileName: string;
  /** Read and ready; absent while it is being read or when it could not be. */
  prepared?: PreparedThermalImage;
  /** Object URL of its infrared picture, for the row's thumbnail. */
  previewUrl?: string;
  /** Why it could not be read. */
  problem?: string;
}

const keyOf = (file: File) => `${file.name}:${file.size}:${file.lastModified}`;

const problemOf = (e: unknown): string => {
  if (e instanceof FlirFileError) {
    if (e.problem === 'not-jpeg') return 'Not a JPEG file.';
    if (e.problem === 'no-thermal-data') return 'No temperature data in this picture.';
    console.warn('thermal image not read:', e.message);
    return 'The temperature data in this picture could not be read.';
  }
  return e instanceof Error && e.message ? e.message : 'This file could not be read.';
};

const UploadThermalImagesButton = () => {
  const navigate = useNavigate();
  const temperatureUnit = useCommonStore((state) => state.temperatureUnit);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [title, setTitle] = useState('');
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<number | null>(null); // 0..100 while uploading
  const inputRef = useRef<HTMLInputElement>(null);
  // The list itself: the reader below runs across renders and must see a row the moment it is added or
  // taken off, so every change is made here first and then shown (setList).
  const itemsRef = useRef<Item[]>([]);
  const setList = (next: Item[]) => {
    itemsRef.current = next;
    setItems(next);
  };
  // The dialog this reading belongs to: files still being read when it closes are dropped.
  const sessionRef = useRef(0);

  const uploading = progress !== null;
  const ready = inCaptureOrder(items.flatMap((i) => (i.prepared ? [{ ...i.prepared, key: i.key }] : [])));
  const reading = items.some((i) => !i.prepared && !i.problem);
  const defaultTitle = ready.length === 1 ? ready[0].title : 'Thermal Images';

  const release = (list: Item[]) => list.forEach((i) => i.previewUrl && URL.revokeObjectURL(i.previewUrl));

  const close = () => {
    if (uploading) return;
    sessionRef.current += 1;
    release(itemsRef.current);
    setList([]);
    setTitle('');
    setOpen(false);
  };
  useEffect(() => () => release(itemsRef.current), []);

  // Read the chosen files one after another (each is a decode and two encodes on this thread).
  const addFiles = async (files: File[]) => {
    const session = sessionRef.current;
    const known = new Set(itemsRef.current.map((i) => i.key));
    const fresh: File[] = [];
    for (const file of files) {
      const key = keyOf(file);
      if (known.has(key)) continue;
      known.add(key);
      fresh.push(file);
    }
    const room = MAX_UPLOAD_PHOTOS - itemsRef.current.length;
    if (fresh.length > room) message.warning(`One upload takes up to ${MAX_UPLOAD_PHOTOS} pictures.`);
    const taken = fresh.slice(0, Math.max(0, room));
    if (taken.length === 0) return;
    setList([...itemsRef.current, ...taken.map((file) => ({ key: keyOf(file), fileName: file.name }))]);
    for (const file of taken) {
      const key = keyOf(file);
      let patch: Partial<Item>;
      try {
        const prepared = await prepareThermalImage(file);
        // (A landscape picture is stored turned: the preview is of it standing upright.)
        patch = { prepared, previewUrl: URL.createObjectURL(prepared.upright ?? prepared.infrared) };
      } catch (e) {
        patch = { problem: problemOf(e) };
      }
      // Closed meanwhile, or the row taken off the list: this picture is nobody's.
      if (session !== sessionRef.current || !itemsRef.current.some((i) => i.key === key)) {
        if (patch.previewUrl) URL.revokeObjectURL(patch.previewUrl);
        if (session !== sessionRef.current) return;
        continue;
      }
      setList(itemsRef.current.map((i) => (i.key === key ? { ...i, ...patch } : i)));
    }
  };

  const remove = (key: string) => {
    release(itemsRef.current.filter((i) => i.key === key));
    setList(itemsRef.current.filter((i) => i.key !== key));
  };

  const upload = async () => {
    const user = useCommonStore.getState().user;
    if (!user || ready.length === 0 || reading || uploading) return;
    setProgress(0);
    try {
      const id = await uploadThermalImages(user, ready, {
        title: title.trim() || defaultTitle,
        thermalUnit: temperatureUnit,
        onProgress: (done, total) => setProgress(Math.round((done / total) * 100)),
      });
      message.success(ready.length === 1 ? 'Picture uploaded.' : `${ready.length} pictures uploaded.`);
      sessionRef.current += 1;
      release(itemsRef.current);
      setList([]);
      setTitle('');
      setProgress(null);
      setOpen(false);
      navigate(`/experiments/${id}`);
    } catch (e) {
      console.error('thermal image upload failed', e);
      message.error('The upload did not go through. Check your connection and try again.');
      setProgress(null);
    }
  };

  const shown = (celsius: number) =>
    (temperatureUnit === TemperatureUnit.fahrenheit ? celsiusToFahrenheit(celsius) : celsius).toFixed(1);
  const unit = temperatureUnit === TemperatureUnit.fahrenheit ? '°F' : '°C';

  const detailOf = (p: PreparedThermalImage) =>
    [`${p.sourceWidth} × ${p.sourceHeight}`, `${shown(p.min)} to ${shown(p.max)} ${unit}`, p.cameraModel]
      .filter(Boolean)
      .join(' · ');

  // Rows: the ready pictures in the order they go up, then the ones being read, then the ones refused.
  const rows = [
    ...ready.map((p) => items.find((i) => i.key === p.key) as Item),
    ...items.filter((i) => !i.prepared && !i.problem),
    ...items.filter((i) => i.problem),
  ];

  return (
    <>
      <button type="button" className="list-btn" onClick={() => setOpen(true)}>
        <Upload size={15} aria-hidden />
        Upload Thermal Images
      </button>
      <Modal
        title="Upload Thermal Images"
        open={open}
        onCancel={close}
        onOk={upload}
        okText={uploading ? 'Uploading…' : 'Upload'}
        okButtonProps={{ disabled: ready.length === 0 || reading, loading: uploading }}
        cancelButtonProps={{ disabled: uploading }}
        closable={!uploading}
        maskClosable={false}
        keyboard={!uploading}
        destroyOnHidden
        width={560}
      >
        <p className="thermal-upload-intro">
          A FLIR thermal camera saves the temperature of every pixel inside its JPEG pictures. Choose one or more of
          them: they are read here in your browser and saved to My Recordings as one set of photos.
        </p>
        <button
          type="button"
          className={`thermal-upload-drop${dragging ? ' is-over' : ''}`}
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (!uploading) addFiles(Array.from(e.dataTransfer.files));
          }}
        >
          <ImagePlus size={22} aria-hidden />
          <span>Choose pictures, or drop them here</span>
        </button>
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,.jpg,.jpeg"
          multiple
          hidden
          onChange={(e) => {
            addFiles(Array.from(e.target.files ?? []));
            e.target.value = ''; // so the same file can be chosen again after it is removed
          }}
        />

        {rows.length > 0 && (
          <ul className="thermal-upload-list">
            {rows.map((item) => (
              <li key={item.key} className={item.problem ? 'thermal-upload-row is-refused' : 'thermal-upload-row'}>
                <span className="thermal-upload-thumb">{item.previewUrl && <img src={item.previewUrl} alt="" />}</span>
                <span className="thermal-upload-text">
                  <span className="thermal-upload-name">{item.fileName}</span>
                  <span className="thermal-upload-detail">
                    {item.prepared ? detailOf(item.prepared) : (item.problem ?? 'Reading…')}
                  </span>
                  {item.prepared?.clipped && (
                    <span className="thermal-upload-detail">
                      Readings above {shown(DAT_MAX_CELSIUS)} {unit} are saved as {shown(DAT_MAX_CELSIUS)} {unit}.
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  className="thermal-upload-remove"
                  aria-label={`Remove ${item.fileName}`}
                  disabled={uploading}
                  onClick={() => remove(item.key)}
                >
                  <X size={16} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}

        {ready.length > 0 && (
          <>
            <label className="thermal-upload-label" htmlFor="thermal-upload-title">
              Title
            </label>
            <Input
              id="thermal-upload-title"
              value={title}
              placeholder={defaultTitle}
              maxLength={120}
              disabled={uploading}
              onChange={(e) => setTitle(e.target.value)}
              onPressEnter={upload}
            />
            <p className="thermal-upload-note">
              Temperatures are saved on a {IR_ARRAY_WIDTH} × {IR_ARRAY_HEIGHT} grid, whatever the camera's own
              resolution. The upload is saved as Link Only; you can change that on its page.
            </p>
          </>
        )}
        {uploading && <Progress percent={progress ?? 0} size="small" status="active" />}
      </Modal>
    </>
  );
};

export default UploadThermalImagesButton;
