import { expect, test } from "bun:test";
import { ReleaseFeedProvider } from "./update-provider";

const url = "https://feed.example/releases/app/desktop/win";
type Args = ConstructorParameters<typeof ReleaseFeedProvider>;

test("an installed app asks for its own block map under the published name", async () => {
  const provider = new ReleaseFeedProvider(
    { provider: "custom", url },
    { channel: null } as unknown as Args[1],
    { platform: "win32" } as unknown as Args[2],
  );
  const files = await provider.getBlockMapFiles(
    new URL(`${url}/Threads-Setup-2.10-x64.exe`),
    "2.9.0",
    "2.10.0",
  );
  expect(files.map(String)).toEqual([
    `${url}/Threads-Setup-2.9-x64.exe.blockmap`,
    `${url}/Threads-Setup-2.10-x64.exe.blockmap`,
  ]);
  expect(provider.isUseMultipleRangeRequest).toBe(false);
});
