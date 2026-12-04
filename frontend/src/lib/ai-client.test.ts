import { afterEach, describe, expect, it, vi } from "vitest";
import { generateAi } from "./ai-client";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("generateAi", () => {
  it("sends the selected feature and returns the generated result", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_URL", "http://localhost/api/");
    const data = { feature: "requirements", mode: "demo", output_markdown: "# Example" };
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ data }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(generateAi({ feature: "requirements", input: "Example" })).resolves.toEqual(data);
    expect(fetchMock).toHaveBeenCalledWith("http://localhost/api/ai/generate", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ feature: "requirements", input: "Example" }),
    }));
  });

  it("reports field-level API errors", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_URL", "http://localhost/api");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(
      { errors: { input: ["Input is required"] } }, { status: 422 },
    )));

    await expect(generateAi({ feature: "requirements", input: "" })).rejects.toThrow("Input is required");
  });
});
