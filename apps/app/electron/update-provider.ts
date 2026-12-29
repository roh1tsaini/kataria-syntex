/**
 * The generic update feed with the previous installer's block map under the name
 * it was published with. electron-updater swaps the running version into the new
 * file name, but files carry the two-part release version (2.4) while the
 * updater knows 2.4.0, so it compared the new installer with itself and then
 * downloaded all of it. With the right map only changed blocks are fetched.
 */
import type { CustomPublishOptions } from "builder-util-runtime";
import { GenericProvider } from "electron-updater/out/providers/GenericProvider";
import { releaseVersion } from "@kataria-syntex/shared/semver";

type Base = ConstructorParameters<typeof GenericProvider>;

export class ReleaseFeedProvider extends GenericProvider {
  constructor(options: CustomPublishOptions, updater: Base[1], run: Base[2]) {
    super({ provider: "generic", url: String(options.url) }, updater, run);
  }

  /** The Worker answers one byte range per request. */
  override get isUseMultipleRangeRequest(): boolean {
    return false;
  }

  override getBlockMapFiles(
    baseUrl: URL,
    oldVersion: string,
    newVersion: string,
    oldBase?: string | null,
  ): URL[] | Promise<URL[]> {
    return super.getBlockMapFiles(
      baseUrl,
      releaseVersion(oldVersion),
      releaseVersion(newVersion),
      oldBase,
    );
  }
}
