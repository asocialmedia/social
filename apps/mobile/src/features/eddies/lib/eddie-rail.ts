// The connector and the comment row use the same origin. The parent avatar
// starts after the row inset. The reply avatar also includes one indent.
export const COMMENT_INSET = 16;
export const COMMENT_AVATAR_SIZE = 40;
export const COMMENT_TOP = 10;
export const AVATAR_CENTER = COMMENT_TOP + COMMENT_AVATAR_SIZE / 2;
export const RAIL_X = COMMENT_INSET + COMMENT_AVATAR_SIZE / 2;
export const REPLY_INDENT = 32;
const REPLY_EDGE = REPLY_INDENT + COMMENT_INSET;
export const RAIL_STROKE = 2;
export const RAIL_LEFT = RAIL_X - RAIL_STROKE / 2;
export const CURVE_RADIUS = REPLY_EDGE - RAIL_X;
export const CURVE_BOX = CURVE_RADIUS + RAIL_STROKE;

export interface EddieRailGeometry {
  curveBox: number;
  curveRadius: number;
  curveTop: number;
  railLeft: number;
  railStroke: number;
  runHeight: number;
  tailLeft: number;
  tailTop: number;
  tailWidth: number;
  verticalHeight: number | null;
}

export function computeEddieRailGeometry(
  avatarCenter: number,
  isLast: boolean
): EddieRailGeometry {
  const runHeight = Math.max(0, avatarCenter - CURVE_RADIUS);
  return {
    curveBox: CURVE_BOX,
    curveRadius: CURVE_RADIUS,
    curveTop: avatarCenter - CURVE_RADIUS - RAIL_STROKE / 2,
    railLeft: RAIL_LEFT,
    railStroke: RAIL_STROKE,
    runHeight,
    tailLeft: REPLY_EDGE - RAIL_STROKE,
    tailTop: avatarCenter - RAIL_STROKE / 2,
    tailWidth: RAIL_STROKE * 2,
    verticalHeight: isLast ? runHeight : null,
  };
}
