import { useMemo } from "react";
import { errorText, useRemote } from "./ui/remote";
import type { Remote } from "./ui/remote";

export function useCommerceResource<T>(path: string | null, parse: (input: unknown) => T, revision = 0): Remote<T> {
  const state = useRemote<unknown>(path, revision);
  return useMemo<Remote<T>>(() => {
    if (state.kind !== "ready") return state;
    try {
      return { ...state, data: parse(state.data) };
    } catch (error) {
      return { kind: "error", message: errorText(error) };
    }
  }, [state, parse]);
}
