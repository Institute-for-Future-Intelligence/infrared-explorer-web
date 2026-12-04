// Which way up the frame on the player is — the turn the capture app filed the capture with
// (measure/core/pictureRotation.ts: the frames, the temperature grid and every sensor's coordinates are
// stored as the sensor saw them, and `rotation` says how to stand them). The player sets it for the
// experiment (and, in a photo set, the photo) it shows; what draws beside the frame and speaks of "across"
// and "down" — the T(x) / T(y) charts — reads it here, so those mean what the eye sees on the frame.
import { create } from 'zustand';
import type { PictureRotation } from './core/pictureRotation';

export const useFrameRotation = create<{ rotation: PictureRotation }>(() => ({ rotation: 0 }));
