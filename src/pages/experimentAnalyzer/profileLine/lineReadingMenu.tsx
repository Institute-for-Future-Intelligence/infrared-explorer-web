// A profile line's "Reading", and a heat flow arrow's "Settings".
//
// What a thermoruler, a thermoprotractor and a heat flow arrow read beyond the profile or the arrows they
// draw is utils/lineReadings.ts; which of those readings a line's label shows is picked here and kept on
// the line (ProfileLine.primary — absent: what it always showed). A heat flow arrow is also set up with
// what it lies on: its thermal conductivity (ProfileLine.k), which its q is worked out with.

import type { ReactNode } from 'react';
import { Modal } from 'antd';
import useCommonStore from '../../../stores/common';
import { ProfileLine, TemperatureUnit } from '../../../types';
import { arcOf, flowOf } from '../../../utils/lineProfile';
import {
  LineFrame,
  conductivityOf,
  fluxWaitsFor,
  lineReading,
  lineReadingChannels,
  lineValueText,
  lineValues,
  withLineReading,
} from '../../../utils/lineReadings';
import { SensorCalibration } from '../../../measure/core/virtualSensors';
import { MENU_ICONS } from '../../../components/menuIcons';
import { MenuItem, radioSubmenu, settingsItem } from '../instruments/instrumentMenu';
import FlowSettings from './flowSettings';

// The line as the store has it now (a menu is built once and its rows are clicked later).
const lineNow = (expId: string, lineId: string) =>
  useCommonStore
    .getState()
    .experimentMap.get(expId)
    ?.profileLines?.find((l) => l.id === lineId);

/**
 * The Reading submenu of a line: what its label shows, each reading with what it is on the frame on screen.
 * Null for a line with the one reading — a folded thermoruler.
 */
export function lineReadingItem(
  expId: string,
  line: ProfileLine,
  frame: LineFrame | null,
  cal: SensorCalibration,
  unit: TemperatureUnit,
): MenuItem | null {
  const channels = lineReadingChannels(line);
  if (channels.length < 2) return null;
  const flow = !!flowOf(line);
  const arc = !!arcOf(line);
  const values = lineValues(line, frame, cal);
  return radioSubmenu<string>({
    key: 'reading',
    label: 'Reading',
    icon: MENU_ICONS.reading,
    value: lineReading(line) ?? channels[0].key,
    options: channels.map((channel, index) => {
      // What a thermoruler and a thermoprotractor always showed is three numbers, not one reading.
      if (index === 0 && !flow)
        return {
          value: channel.key,
          label: (
            <>
              <b>T</b> Lowest – highest, and the mean
            </>
          ),
          title: 'Show the lowest, the highest and the mean on the label',
        };
      const waits = channel.key === 'q' ? fluxWaitsFor(conductivityOf(line), cal) : null;
      return {
        value: channel.key,
        label: (
          <>
            <b>{channel.label}</b> {channel.name}
          </>
        ),
        note: waits ? '—' : frame ? lineValueText(line, channel.key, values, cal, unit) : flow ? '—' : undefined,
        title:
          waits ??
          (flow && channel.key === 'dir'
            ? 'Show the direction on the label, and the large arrow across the region'
            : flow && channel.key === 'mean'
              ? 'Show the mean on the label, and draw it on T(t)'
              : !flow && !arc
                ? 'Show the slope of the temperature along the ruler on the label'
                : 'Show this reading on the label'),
      };
    }),
    onPick: (key) => {
      const now = lineNow(expId, line.id);
      if (now) useCommonStore.getState().updateProfileLine(expId, withLineReading(now, key));
    },
  });
}

// ---- A heat flow arrow's settings: what it lies on --------------------------------------------------------

/** "Settings": what a heat flow arrow is set up with — the material it lies on, picked or typed. */
export const flowSettingsItem = (expId: string, lineId: string, title: ReactNode, frame: LineFrame | null): MenuItem =>
  settingsItem(() => {
    const modal = Modal.info({
      title,
      icon: null,
      okText: 'Done',
      width: 460,
      centered: true,
      maskClosable: true,
      className: 'vsensor-settings',
      content: <FlowSettings expId={expId} lineId={lineId} frame={frame} onScaleAdded={() => modal.destroy()} />,
    });
  });
