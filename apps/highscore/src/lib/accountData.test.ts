import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { forgetAccountData } from "./accountData";

describe("forgetAccountData", () => {
  it("drops every cached query, so the next account starts from the server", () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(["games", "mine", "2026-12-08"], { games: ["the last account's"] });
    queryClient.setQueryData(["users", "flags"], { flags: { "push.pokes-launch-prompt": {} } });
    queryClient.setQueryData(["inbox"], { items: [{ id: "x" }] });
    const clearDeviceCaches = vi.fn();

    forgetAccountData(queryClient, clearDeviceCaches);

    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    expect(queryClient.getQueryData(["users", "flags"])).toBeUndefined();
    expect(clearDeviceCaches).toHaveBeenCalledOnce();
  });
});
