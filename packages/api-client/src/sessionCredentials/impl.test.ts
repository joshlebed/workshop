import { expect, it, vi } from "vitest";
import { removeItem, setItem } from "../storage";
import { clearSessionCredentials, persistSessionCredentials } from "./impl";

vi.mock("../storage", () => ({ setItem: vi.fn(), removeItem: vi.fn() }));

it("a failed access write waits for its refresh write before a queued logout can erase both", async () => {
  const held = Promise.withResolvers<void>();
  vi.mocked(setItem).mockRejectedValueOnce(new Error("locked")).mockReturnValueOnce(held.promise);
  const save = persistSessionCredentials({
    sessionMode: "managed",
    token: "access",
    refreshToken: "refresh",
    impersonation: null,
    needsDisplayName: false,
    user: {
      id: "A",
      displayName: "A",
      isAdmin: false,
      email: null,
      avatarUrl: null,
      letterboxdUsername: null,
      createdAt: "",
      updatedAt: "",
    },
  });
  const logout = save.catch(clearSessionCredentials);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(removeItem).not.toHaveBeenCalled();
  held.resolve();
  await expect(save).rejects.toThrow("locked");
  await logout;
  expect(removeItem).toHaveBeenCalledTimes(2);
});
