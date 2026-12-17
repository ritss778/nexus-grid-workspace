import { installMagnetic } from "./useMagnetic";
import { installPillGlide } from "./PillGlide";
import { installSkeletonHandoff } from "./skeletonHandoff";

export { HoldButton, type HoldButtonProps } from "./HoldButton";
export { LiquidHeart, type LiquidHeartProps, type LiquidVariant } from "./LiquidHeart";
export { OriginMenu, computeMenuOrigin, useMenuHighlight, type OriginMenuProps } from "./OriginMenu";
export { PillGlide, installPillGlide } from "./PillGlide";
export { ProgressButton, useProgressAction, type ProgressButtonProps, type ProgressState } from "./ProgressButton";
export { SearchExpand, type SearchExpandProps } from "./SearchExpand";
export { Slider, type SliderProps } from "./Slider";
export { installSkeletonHandoff } from "./skeletonHandoff";
export { installMagnetic, prefersReducedMotion } from "./useMagnetic";

let installedCleanup: (() => void) | null = null;

/**
 * Installs all global, delegated motion enhancers once at app startup.
 */
export function installMotion(): () => void {
  if (installedCleanup) return installedCleanup;
  const offMag = installMagnetic();
  const offPill = installPillGlide();
  const offSkel = installSkeletonHandoff();
  installedCleanup = () => {
    offMag();
    offPill();
    offSkel();
    installedCleanup = null;
  };
  return installedCleanup;
}
