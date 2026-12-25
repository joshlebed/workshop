import { beforeEach, describe, expect, it, vi } from "vitest";

// `Settings` as iOS has it: JS keeps its own copy for this launch, and what
// crosses to NSUserDefaults loses its null values (`RCTTurboModule.mm`,
// `convertJSIObjectToNSDictionary`).
const { disk, launch, Settings } = vi.hoisted(() => {
  const disk: Record<string, unknown> = {};
  let copy: Record<string, unknown> = {};
  return {
    disk,
    launch: () => {
      copy = { ...disk };
    },
    Settings: {
      get: (key: string) => copy[key],
      set: (values: Record<string, unknown>) => {
        Object.assign(copy, values);
        for (const [key, value] of Object.entries(values)) if (value != null) disk[key] = value;
      },
    },
  };
});
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, Settings }));

import { deviceCacheGet, deviceCacheRemove, deviceCacheSet } from "./impl";

describe("deviceCache on iOS", () => {
  beforeEach(() => {
    for (const key of Object.keys(disk)) delete disk[key];
    launch();
  });

  it("keeps a value across launches", () => {
    deviceCacheSet("k", "v");
    launch();
    expect(deviceCacheGet("k")).toBe("v");
    expect(deviceCacheGet("other")).toBeNull();
  });

  it("keeps a removed value removed across launches", () => {
    deviceCacheSet("k", "v");
    deviceCacheRemove("k");
    expect(deviceCacheGet("k")).toBeNull();
    launch();
    expect(deviceCacheGet("k")).toBeNull();
    expect(JSON.stringify(disk)).not.toContain('"v"');
  });
});
