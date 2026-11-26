import type { Metadata } from "next";
import { ModelLab } from "./model-lab";
import "./model-lab.css";

export const metadata: Metadata = {
  title: "Model Lab",
  description:
    "Explore a living miniature world of autonomous agents training, evaluating, and enhancing video at FORGE.",
};

export default function ModelLabPage() {
  return <ModelLab />;
}
