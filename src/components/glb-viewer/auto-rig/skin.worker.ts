import { computeSkinWeights, type SkinInput } from "./skin-weights";

/** Skin weights off the main thread: a 1M-vertex model takes a few seconds. */
const scope = self as unknown as Worker;

scope.onmessage = (event: MessageEvent<SkinInput>) => {
  try {
    const out = computeSkinWeights(event.data, (stage) => scope.postMessage({ type: "progress", stage }));
    scope.postMessage({ type: "done", joints: out.joints, weights: out.weights }, [out.joints.buffer, out.weights.buffer]);
  } catch (error) {
    scope.postMessage({ type: "error", message: (error as Error).message });
  }
};
