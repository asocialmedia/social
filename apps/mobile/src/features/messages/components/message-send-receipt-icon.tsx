import { useEffect } from "react";
import {
  cancelAnimation,
  createAnimatedComponent,
  Easing,
  useAnimatedProps,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";

const AnimatedPath = createAnimatedComponent(Path);
const FULL_TURN = Math.PI * 2;

function shape(rotation: number, progress: number): string {
  "worklet";
  let path = "";
  for (let point = 0; point <= 24; point += 1) {
    const angle = ((205 - 10 * point) * Math.PI) / 180 + rotation;
    const x = 12 + Math.cos(angle) * 7.15;
    const y = 12 + Math.sin(angle) * 7.15;
    const checkX = point < 8 ? 5.8 + point * 0.5 : 9.8 + (point - 8) * 0.5375;
    const checkY =
      point < 8 ? 12.25 + point * 0.48125 : 16.1 - (point - 8) * 0.53125;
    const nextX = x + (checkX - x) * progress;
    const nextY = y + (checkY - y) * progress;
    path += `${point ? "L" : "M"}${nextX.toFixed(2)} ${nextY.toFixed(2)}`;
  }
  return path;
}

// oxlint-disable react/immutability -- Shared values drive the SVG on the UI thread.
export function MessageSendReceiptIcon({
  color,
  pending,
  double,
}: {
  color: string;
  pending: boolean;
  double: boolean;
}) {
  const reducedMotion = useReducedMotion();
  const rotation = useSharedValue(0);
  const morph = useSharedValue(pending ? 0 : 1);
  useEffect(() => {
    if (reducedMotion) {
      rotation.value = 0;
      morph.value = pending ? 0 : 1;
      return;
    }
    if (pending) {
      rotation.value = 0;
      morph.value = 0;
      rotation.value = withRepeat(
        withTiming(FULL_TURN, { duration: 690, easing: Easing.linear }),
        -1
      );
    } else {
      cancelAnimation(rotation);
      const target = rotation.value > Math.PI ? FULL_TURN : 0;
      rotation.value = withTiming(target, {
        duration: 60,
        easing: Easing.out(Easing.quad),
      });
      morph.value = withDelay(
        60,
        withTiming(1, { duration: 170, easing: Easing.inOut(Easing.cubic) })
      );
    }
    return () => {
      cancelAnimation(rotation);
      cancelAnimation(morph);
    };
  }, [morph, pending, reducedMotion, rotation]);
  const firstStroke = useAnimatedProps(() => ({
    d: shape(rotation.value, morph.value),
  }));
  const secondStroke = useAnimatedProps(() => ({
    opacity: Math.max(0, (morph.value - 0.8) * 5),
  }));
  return (
    <Svg
      width={18}
      height={18}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={2.5}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <AnimatedPath animatedProps={firstStroke} />
      {double ? (
        <AnimatedPath d="m13.5 16.2 7.4-7.3" animatedProps={secondStroke} />
      ) : null}
    </Svg>
  );
}
