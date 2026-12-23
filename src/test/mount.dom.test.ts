import { describe, expect, it } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import Fixture from "./Fixture.svelte";

describe("jsdom mounting", () => {
  it("renders text and updates on click", () => {
    const target = document.createElement("div");
    document.body.appendChild(target);
    const app = mount(Fixture, { target });
    flushSync();
    expect(target.querySelector("[data-testid=label]")?.textContent).toBe("Hello fixture");
    const button = target.querySelector("button")!;
    expect(button.textContent).toBe("Clicked 0");
    button.click();
    flushSync();
    expect(button.textContent).toBe("Clicked 1");
    unmount(app);
    target.remove();
  });
});
