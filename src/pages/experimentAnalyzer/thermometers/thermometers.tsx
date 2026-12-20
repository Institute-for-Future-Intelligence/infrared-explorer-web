import { DragEvent } from 'react';
import Thermometer from './thermometer';
import { framePointAt } from '../../../measure/framePointer';
import { FrameOnScreen } from '../instruments/thermometerReadings';

interface Props {
  thermometersId: string[];
  onUpdate: (id: string, x: number, y: number) => void;
  // Drop a new thermometer at the given [0,1] image coordinates (drag from the ToolBar add button).
  onAdd?: (x: number, y: number) => void;
  // Δ frame-difference mode: each probe shows Δ<name> and its (current − reference) reading (see Thermometer).
  showDiff?: boolean;
  refBuffer?: ArrayBuffer;
  // The T(t) chart's reference thermometer (chartSettings.line.referenceId), if any: that probe's label
  // says so on the frame (see Thermometer).
  referenceId?: string | null;
  // The frame on screen: what a thermometer that shows more than its temperature (σ, Tmax, Tmin, dT/dt:
  // instruments/thermometerReadings.ts) reads it from.
  frame?: FrameOnScreen;
}

export const THERMOMETERS_WRAPPER_ID = 'thermometers-wrapper';
// dataTransfer marker so only the ToolBar "Add a thermometer" drag drops a thermometer.
export const DND_ADD_THERMOMETER = 'application/x-add-thermometer';

// Deselecting and the Delete key are shared with the lines and notes: see useFrameSelectionControls.
const Thermometers = ({ thermometersId, onUpdate, onAdd, showDiff, refBuffer, referenceId, frame }: Props) => {
  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (onAdd && e.dataTransfer.types.includes(DND_ADD_THERMOMETER)) e.preventDefault();
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    if (!onAdd || !e.dataTransfer.types.includes(DND_ADD_THERMOMETER)) return;
    e.preventDefault();
    // (Where the drop is on the frame as stored: the frame may be shown turned — measure/framePointer.ts.)
    const at = framePointAt(e.currentTarget, e.clientX, e.clientY);
    if (at.width <= 0 || at.height <= 0) return;
    onAdd(Math.min(1, Math.max(0, at.fx)), Math.min(1, Math.max(0, at.fy)));
  };

  return (
    <div id={THERMOMETERS_WRAPPER_ID} onDragOver={onDragOver} onDrop={onDrop}>
      {thermometersId.map((id, index) => (
        <Thermometer
          key={id}
          index={index}
          id={id}
          onUpdate={onUpdate}
          showDiff={showDiff}
          refBuffer={refBuffer}
          isReference={!!referenceId && referenceId === id}
          frame={frame}
        />
      ))}
    </div>
  );
};

export default Thermometers;
