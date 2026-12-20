// A heat flow arrow's settings: what it lies on (its menu's "Settings": lineReadingMenu.tsx flowSettingsItem).

import { Button, InputNumber, Select } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import useCommonStore from '../../../stores/common';
import { ProfileLine } from '../../../types';
import { LineFrame, conductivityOf, withConductivity } from '../../../utils/lineReadings';
import { CONDUCTIVITIES } from '../../../measure/core/virtualSensors';
import { calibrationOf } from '../sensors/sensorReadings';
import { addLengthScale, useSensors } from '../sensors/sensorStore';

const NO_LINES: ProfileLine[] = [];

// The line as the store holds it now (a window opened from a menu outlives the menu's own copy).
const lineNow = (expId: string, lineId: string) =>
  useCommonStore
    .getState()
    .experimentMap.get(expId)
    ?.profileLines?.find((l) => l.id === lineId);

// The sensors' own settings rows (sensors/sensorSettings.tsx): what it is commonly — a pick fills the number
// in, and a number typed that is one of them names it — and the number itself. Every change takes at once.
// Without a length scale on the picture the way to one is here, as in a sensor's settings: the bar is put
// on the picture, selected, and the window gets out of its way.
const FlowSettings = ({
  expId,
  lineId,
  frame,
  onScaleAdded,
}: {
  expId: string;
  lineId: string;
  frame: LineFrame | null;
  onScaleAdded: () => void;
}) => {
  const hasScale = !!calibrationOf(useSensors(expId)).cmPerPx;
  const line = (useCommonStore((state) => state.experimentMap.get(expId)?.profileLines) ?? NO_LINES).find(
    (l) => l.id === lineId,
  );
  const k = line ? conductivityOf(line) : null;
  const setK = (value: number | null) => {
    const now = lineNow(expId, lineId);
    if (now) useCommonStore.getState().updateProfileLine(expId, withConductivity(now, value));
  };
  return (
    <>
      <div className="vsensor-field">
        <label htmlFor="flow-k-preset">Material</label>
        <Select<number>
          id="flow-k-preset"
          value={CONDUCTIVITIES.find((o) => o.value === k)?.value}
          placeholder={k == null ? 'Choose one' : 'Custom'}
          options={CONDUCTIVITIES.map((o) => ({ value: o.value, label: o.name }))}
          optionRender={(option) => (
            <span className="vsensor-preset-option">
              {option.label}
              <span>{option.value}</span>
            </span>
          )}
          onChange={(v) => setK(v)}
        />
      </div>
      <div className="vsensor-field">
        <label htmlFor="flow-k">Thermal conductivity k</label>
        <div className="vsensor-field-input">
          <InputNumber
            id="flow-k"
            value={k}
            step={0.1}
            placeholder="not set"
            onChange={(v) => setK(typeof v === 'number' ? v : null)}
          />
          <span className="vsensor-field-unit">W/(m·K)</span>
        </div>
        <div className="vsensor-field-help">
          With a length scale on the picture, the gradient is also read as a heat flux, q = k·|∇T|.
        </div>
      </div>
      {!hasScale && (
        <div className="vsensor-field">
          <label>Length scale</label>
          <div className="vsensor-field-input">
            <Button
              size="small"
              icon={<PlusOutlined />}
              onClick={() => {
                // (Laid out in the frame's own pixels: the menu does not know the size of the player's box.)
                const view = { width: frame?.width || 360, height: frame?.height || 480 };
                if (addLengthScale(expId, view, frame)) onScaleAdded();
              }}
            >
              Add length scale
            </Button>
          </div>
          <div className="vsensor-field-help">
            q needs a length scale on the picture: a bar laid along something whose length you know.
          </div>
        </div>
      )}
    </>
  );
};

export default FlowSettings;
