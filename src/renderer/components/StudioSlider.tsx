import type { CSSProperties, InputHTMLAttributes } from "react";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "min" | "max" | "value"> & {
  min: number; max: number; value: number; vertical?: boolean;
};

export default function StudioSlider({ min, max, value, vertical, ...props }: Props) {
  const fill = 100 * (value - min) / (max - min);
  return <input {...props} type="range" className="studio-slider" min={min} max={max} value={value}
    aria-orientation={vertical ? "vertical" : "horizontal"} style={{ "--slider-fill": `${fill}%` } as CSSProperties} />;
}
