import { rgb } from 'pdf-lib';

export const MM_TO_PT = 72 / 25.4;

export function mm(value: number): number {
  return value * MM_TO_PT;
}

/**
 * Single centralized layout & styling config for CR80 portrait ID cards (54 x 85.6 mm).
 * Tuned so swapping real artwork in /assets/ only requires adjusting numbers here.
 */
export const CARD_LAYOUT = {
  widthMm: 54,
  heightMm: 85.6,
  widthPt: mm(54), // ~153.07 pt
  heightPt: mm(85.6), // ~242.65 pt

  marginX: mm(3),
  headerBandHeight: mm(14),
  footerBandHeight: mm(7.5),

  checkerCellPt: mm(3.6),

  crest: {
    x: mm(3),
    yFromTop: mm(11),
    size: mm(8.5),
  },

  headerTitle: {
    x: mm(12.8),
    yFromTop: mm(5.6),
    fontSize: 6.2,
    lineHeight: 7.4,
    maxWidth: mm(38.5),
  },

  cardKindBanner: {
    yFromTop: mm(17.5),
    height: mm(5),
    fontSize: 7.2,
  },

  photo: {
    diameter: mm(21),
    yFromTop: mm(42.5), // bottom edge of 21 mm circle starting below banner
    pixelSize: 180,
  },

  details: {
    startYFromTop: mm(46.5),
    nameFontSize: 7.8,
    labelFontSize: 5.5,
    valueFontSize: 6.4,
    lineStep: mm(3.3),
    maxTextWidth: mm(33),
  },

  qr: {
    size: mm(12), // ~34.02 pt (approx 12 mm square)
    x: mm(39),
    yFromBottom: mm(9.5),
  },

  campusTag: {
    x: mm(3),
    yFromBottom: mm(1.8),
    width: mm(48),
    height: mm(5),
    fontSize: 6,
  },

  back: {
    paddingX: mm(4),
    stripeYFromTop: mm(15.5),
    stripeHeight: mm(4.5),
    headingYFromTop: mm(7.5),
    cardNumberYFromTop: mm(25),
    addressYFromTop: mm(35),
    returnTextYFromTop: mm(55),
    headingFontSize: 7,
    bodyFontSize: 6.4,
    lineHeight: 8.5,
  },

  colors: {
    primaryBlue: rgb(0.05, 0.23, 0.48),
    accentBlue: rgb(0.14, 0.39, 0.72),
    checkerLight: rgb(0.92, 0.95, 0.99),
    white: rgb(1, 1, 1),
    darkText: rgb(0.08, 0.1, 0.14),
    mutedText: rgb(0.32, 0.36, 0.42),
    gold: rgb(0.84, 0.65, 0.14),
    borderGray: rgb(0.78, 0.82, 0.88),
  },
} as const;
