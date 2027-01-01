import { Download } from "lucide-react";
import type { LikelyDownloadTarget } from "@/lib/likely-download-target";
import {
  AndroidGlyph,
  AppleGlyph,
  LinuxGlyph,
  WindowsGlyph,
} from "@/ui/components/brand-icons";
import { Button } from "@/ui/components/ui/button";
import { Card } from "@/ui/components/ui/card";
import "@/ui/styles/download.css";

type Build = { key: LikelyDownloadTarget; detail: string };
type Platform = {
  name: string;
  icon: typeof WindowsGlyph;
  builds: readonly Build[];
};

const PLATFORMS: readonly Platform[] = [
  {
    name: "Windows",
    icon: WindowsGlyph,
    builds: [
      { key: "win-x64", detail: "64-bit" },
      { key: "win-arm64", detail: "ARM" },
    ],
  },
  {
    name: "macOS",
    icon: AppleGlyph,
    builds: [{ key: "mac-arm64", detail: "Apple Silicon" }],
  },
  {
    name: "Linux",
    icon: LinuxGlyph,
    builds: [
      { key: "linux-x64", detail: "64-bit" },
      { key: "linux-arm64", detail: "ARM" },
    ],
  },
  {
    name: "Android",
    icon: AndroidGlyph,
    builds: [{ key: "android", detail: "APK" }],
  },
];

/** The card for this device, then a row for every other platform. Without
 *  `links` the same cards wait, switched off. */
export function DownloadCards({
  primaryKey,
  links,
  androidSize,
}: {
  primaryKey: LikelyDownloadTarget | null;
  /** The published files; undefined while they are being read. */
  links?: Partial<Record<LikelyDownloadTarget, string>>;
  /** Such as "28.4 MB". */
  androidSize?: string;
}) {
  const detailOf = ({ key, detail }: Build) =>
    key === "android" && androidSize ? `${detail} · ${androidSize}` : detail;
  const button = (platform: Platform, build: Build, label: string) => {
    const href = links?.[build.key];
    const primary = build.key === primaryKey;
    const name = `Download for ${platform.name}, ${build.detail}`;
    return (
      <Button
        key={build.key}
        render={href ? <a href={href} download aria-label={name} /> : undefined}
        nativeButton={!href}
        disabled={!href}
        variant={primary ? "default" : "outline"}
        size={primary ? "default" : "sm"}
        aria-label={name}
        className={primary ? "download-primary-action" : undefined}
      >
        <Download aria-hidden />
        {label}
      </Button>
    );
  };
  const rows = PLATFORMS.map((platform) => ({
    platform,
    builds: platform.builds.filter(
      ({ key }) => key !== primaryKey && (!links || links[key]),
    ),
  })).filter(({ builds }) => builds.length > 0);

  return (
    <div className="download-cards" aria-busy={links ? undefined : true}>
      {PLATFORMS.map((platform) => {
        const build = platform.builds.find(({ key }) => key === primaryKey);
        if (!build) return null;
        return (
          <Card key={platform.name} className="download-primary">
            <div className="download-primary-main">
              <span className="download-icon-tile" aria-hidden="true">
                <platform.icon />
              </span>
              <div className="download-primary-copy">
                <h2 className="section-title">{platform.name}</h2>
                <p className="download-meta">{detailOf(build)}</p>
              </div>
            </div>
            {button(platform, build, "Download")}
          </Card>
        );
      })}
      {rows.length > 0 && (
        <Card className="download-list-card">
          <div className="download-list-head">
            <h2 className="section-title">
              {primaryKey ? "Other devices" : "All devices"}
            </h2>
          </div>
          <ul className="download-rows">
            {rows.map(({ platform, builds }) => {
              const single = builds.length === 1 ? builds[0] : undefined;
              return (
                <li key={platform.name} className="download-row">
                  <div className="download-row-main">
                    <span className="download-row-icon" aria-hidden="true">
                      <platform.icon />
                    </span>
                    <div className="download-row-copy">
                      <span className="download-row-name">{platform.name}</span>
                      {single && (
                        <span className="download-meta">
                          {detailOf(single)}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="download-row-actions">
                    {builds.map((build) =>
                      button(
                        platform,
                        build,
                        single ? "Download" : build.detail,
                      ),
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </div>
  );
}
