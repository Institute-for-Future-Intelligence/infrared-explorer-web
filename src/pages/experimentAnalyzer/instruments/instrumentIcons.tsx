// The glyphs of the instruments put on the frame, as the toolbar's keys carry them and the catalog's cards
// show them (sensors/sensorLibrary.tsx). Each is drawn in the 24 px box of a toolbar key; whoever shows one
// gives the root its fill and stroke, and each shape opts out of the one it does not want.
import ThermometerSVG from '../../../assets/thermometer.svg?react';

export type IconSVG = React.FunctionComponent<React.SVGProps<SVGSVGElement> & { title?: string }>;

export const ThermometerIcon: IconSVG = ThermometerSVG;

// The thermoruler's glyph: the marker it draws — the app's thermoruler (a band with
// inward ticks on both edges and a row of holes down the middle, see profileLine.tsx) laid diagonally.
export const RulerIcon: IconSVG = (props) => (
  <svg viewBox="0 0 24 24" {...props}>
    <g transform="rotate(-45 12 12)">
      <rect x="2.5" y="8.75" width="19" height="6.5" rx="1" fill="none" strokeWidth="1.5" />
      <path
        d="M6.3 8.75v1.6M10.1 8.75v1.6M13.9 8.75v1.6M17.7 8.75v1.6M6.3 15.25v-1.6M10.1 15.25v-1.6M13.9 15.25v-1.6M17.7 15.25v-1.6"
        fill="none"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
      <circle cx="6.3" cy="12" r="0.95" stroke="none" />
      <circle cx="10.1" cy="12" r="0.95" stroke="none" />
      <circle cx="13.9" cy="12" r="0.95" stroke="none" />
      <circle cx="17.7" cy="12" r="0.95" stroke="none" />
    </g>
  </svg>
);

// The thermoprotractor's glyph: the marker it adds — a half ring with ticks along it and the arms down to
// its centre.
export const ProtractorIcon: IconSVG = (props) => (
  <svg viewBox="0 0 24 24" {...props}>
    <path d="M2.5 17a9.5 9.5 0 0 1 19 0" fill="none" strokeWidth="1.6" strokeLinecap="round" />
    <path d="M7 17a5 5 0 0 1 10 0" fill="none" strokeWidth="1.6" strokeLinecap="round" />
    <path d="M2.5 17h4.5M17 17h4.5" fill="none" strokeWidth="1.6" strokeLinecap="round" />
    <path
      d="M12 7.5v2.2M5.3 10.3l1.6 1.6M18.7 10.3l-1.6 1.6M8.1 8.2l.9 1.9M15.9 8.2l-.9 1.9"
      fill="none"
      strokeWidth="1.2"
      strokeLinecap="round"
    />
    <circle cx="12" cy="17" r="1.1" stroke="none" />
  </svg>
);

// The heat flow arrow's glyph: the region it reads, and the arrow through it from the hot side to the cold.
export const HeatFlowIcon: IconSVG = (props) => (
  <svg viewBox="0 0 24 24" {...props}>
    <circle cx="12" cy="12" r="9" fill="none" strokeWidth="1.5" strokeDasharray="2.6 2.4" />
    <path d="M7 17 L15.5 8.5" fill="none" strokeWidth="2" strokeLinecap="round" />
    <path d="M17.5 6.5 L16.6 11.6 L12.4 7.4 Z" strokeWidth="1" strokeLinejoin="round" />
  </svg>
);

// A thermometer over an area ("Area"): the region it reads, with the hottest and the coldest point it finds
// in it.
export const AreaIcon: IconSVG = (props) => (
  <svg viewBox="0 0 24 24" {...props}>
    <rect x="3" y="5" width="18" height="14" rx="1.2" fill="none" strokeWidth="1.6" />
    <circle cx="15.5" cy="9.8" r="2" stroke="none" />
    <circle cx="8.3" cy="14.6" r="1.7" fill="none" strokeWidth="1.3" />
  </svg>
);

// The length scale's glyph: a known length between two marks, as a drawing dimensions one. (Not the bar
// with ticks it is on the picture: the toolbar's "Scale bar" key, the temperature scale's, is one already.)
export const LengthScaleIcon: IconSVG = (props) => (
  <svg viewBox="0 0 24 24" {...props}>
    <path d="M3 6.5v11M21 6.5v11" fill="none" strokeWidth="1.6" strokeLinecap="round" />
    <path d="M6.2 12h11.6" fill="none" strokeWidth="1.6" strokeLinecap="round" />
    <path
      d="M9 9.2 6.2 12 9 14.8M15 9.2l2.8 2.8-2.8 2.8"
      fill="none"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

// The sensor library's glyph (sensors/sensorLibrary.tsx): three instruments of different kinds — two probes
// on a lead, a ring with its hand, a region.
export const MoreInstrumentsIcon: IconSVG = (props) => (
  <svg viewBox="0 0 24 24" {...props}>
    <path d="M4.5 8.5 L11 4.5" fill="none" strokeWidth="1.5" strokeLinecap="round" />
    <circle cx="4.5" cy="8.5" r="2.2" strokeWidth="1" />
    <circle cx="11" cy="4.5" r="2.2" strokeWidth="1" />
    <circle cx="17.5" cy="9" r="4.5" fill="none" strokeWidth="1.5" />
    <path d="M17.5 9 L20.2 6.3" fill="none" strokeWidth="1.5" strokeLinecap="round" />
    <rect x="3.5" y="14" width="10" height="7" rx="1" fill="none" strokeWidth="1.5" strokeDasharray="2.4 1.8" />
    <path d="M17 15.5 v6 M14 18.5 h6" fill="none" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);
