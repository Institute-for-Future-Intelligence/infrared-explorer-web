// The charts the open recording shows, for the page: what the chips offer (charts/chartToggles.tsx) and
// what the grid holds (charts/chartManager.tsx). Which those are is utils/chartsToDraw.ts chartsShown.

import { useMemo } from 'react';
import useCommonStore from '../../../stores/common';
import { ProfileLine } from '../../../types';
import { ChartsShown, RecordingKind, chartsShown } from '../../../utils/chartsToDraw';
import { useThermometers } from '../instruments/thermometerReadings';
import { calibrationOf } from '../sensors/sensorReadings';
import { useSensors } from '../sensors/sensorStore';

const NO_LINES: ProfileLine[] = [];

/**
 * The charts the open recording shows, with what is on its frame now: the same object until something a
 * chart depends on changes (a thermometer moved by a frame of playback is not such a thing).
 */
export function useChartsShown(expId: string, recording: RecordingKind): ChartsShown {
  const thermometers = useThermometers(expId);
  const sensors = useSensors(expId);
  const profileLines = useCommonStore((state) => state.experimentMap.get(expId)?.profileLines) ?? NO_LINES;
  const graphsOptions = useCommonStore((state) => state.experimentMap.get(expId)?.graphsOptions);
  const readings = useCommonStore((state) => state.experimentMap.get(expId)?.chartSettings?.readings);
  const { photoSet, visible } = recording;
  return useMemo(
    () =>
      chartsShown(
        { thermometers, profileLines, sensors },
        { graphsOptions, chartSettings: { readings } },
        { photoSet, visible },
        !!calibrationOf(sensors).cmPerPx,
      ),
    [thermometers, profileLines, sensors, graphsOptions, readings, photoSet, visible],
  );
}
