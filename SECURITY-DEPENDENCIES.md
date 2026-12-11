# Dependency security findings

Review date: 29 October 2026. Status: advisory inventory and triage; targeted security updates selected for the final plan. Exact versions and implementation remain unapproved.

## How to read this report

- Main review: [SECURITY-REVIEW.md](SECURITY-REVIEW.md), finding S25. Proposed work and decisions: [backlog](apps/app/backlog.md#security-review-approved-implementation).
- Command run from the repository root: `bun --no-env-file audit --json`. It disables Bun's automatic environment-file loading and does not install or update packages. Two read-only invocations were used to inspect and retain the complete structured result.
- Result: exit 1; 60 advisory/range records across 13 package names, representing 55 distinct advisory URLs. Duplicate records for different Undici version ranges are combined below. These are registry matches, not 55 proven exploitable application vulnerabilities.
- Versions below are from the current `bun.lock`, including nested copies, not inferred from manifest ranges. Severity and affected ranges are the audit feed's labels; actual application risk also depends on runtime, caller and attack prerequisites.
- All reported findings are retained below. Not every advisory's primary patch or every transitive caller was independently investigated. No runtime exploit, native-library scan or production bundle inspection was performed.
- No patch version is designated as the final update plan. Recheck official advisories, compatibility and all matched ranges at approval time. Do not run a blanket dependency upgrade.

## Maintainer evidence checked

- [Electron certificate mitigation](https://github.com/electron/electron/security/advisories/GHSA-jr5w-w6x2-84p9): affected 43.x versions below 43.8.1; relevant to this networked desktop app. The maintainer requires a patched runtime.
- [Hono serveStatic path decoding](https://github.com/honojs/hono/security/advisories/GHSA-5r4p-p66f-jhc7): its stated static-middleware precondition is absent from the reviewed business server.
- [Next ImageResponse advisory](https://github.com/vercel/next.js/security/advisories/GHSA-vcvr-r3jv-pc5j) and [SVG image-optimization advisory](https://github.com/vercel/next.js/security/advisories/GHSA-2464-fhr4-w9xw): the inspected website does not establish either runtime path. The latter also explains why the root sharp override matters.
- [Zod maintainer patch](https://github.com/colinhacks/zod/commit/a0ebf970f2d752e5f58527cd2942ff48be4f46bd) moves collection size checks before element parsing; the [registry advisory](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) supplies the reported affected range. Confirm the selected release includes the patch before implementation.

## Package inventory and applicability

### deepmerge

- Locked: `4.3.1`.
- Triage: Transitive merge utility. Establish caller and attacker-controlled-object reachability before assigning application severity.

| Reported severity | Advisory                                                                                                                    | Reported affected range |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| low               | [deepmerge mergeObject() allows prototype poisoning of returned objects](https://github.com/advisories/GHSA-gcqx-w48m-w2h4) | `>=4.2.0 <=4.3.1`       |

### electron

- Locked: `43.6.0`.
- Triage: Shipped desktop runtime despite being listed under devDependencies. The maintainer confirms the locked 43.6.0 predates the 43.8.1 certificate mitigation. Network interception plus an affected certificate is a stated prerequisite; this app makes TLS API/update requests. Denied HID/USB/pointer-lock permissions and blocked new windows reduce some other advisory paths; they do not fix the TLS runtime issue.

| Reported severity | Advisory                                                                                                                                 | Reported affected range    |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| moderate          | [Electron: HID and USB permission checks can be attributed to the wrong origin](https://github.com/advisories/GHSA-fw47-9c62-h3vw)       | `>=43.0.0-alpha.1 <43.7.0` |
| moderate          | [Electron: SameSite cookie restrictions are not applied to windows opened from links](https://github.com/advisories/GHSA-2p8c-gr87-2676) | `>=43.0.0-alpha.1 <43.7.0` |
| moderate          | [Electron: Pointer lock permission requests can be attributed to the wrong frame](https://github.com/advisories/GHSA-x562-297c-g43g)     | `>=43.0.0-alpha.1 <43.7.6` |
| low               | [Electron: Frame subscription trusts GPU-supplied frame geometry](https://github.com/advisories/GHSA-3qxv-5xgr-q7w9)                     | `>=43.0.0-alpha.1 <43.7.3` |
| low               | [Electron: Off-screen rendering on macOS trusts GPU-supplied frame geometry](https://github.com/advisories/GHSA-h3v5-h239-pg29)          | `>=43.0.0-alpha.1 <43.7.3` |
| moderate          | [Electron: openExternal permission requests can be attributed to the wrong origin](https://github.com/advisories/GHSA-997q-gvvc-jwmx)    | `>=43.0.0-alpha.1 <43.7.0` |
| high              | [Electron: Mitigation for compromised eMudhra intermediate certificates](https://github.com/advisories/GHSA-jr5w-w6x2-84p9)              | `>=43.0.0-alpha.1 <43.8.1` |

### fast-uri

- Locked: `3.1.8`.
- Triage: Transitive URI parser. Caller/runtime reachability is pending; do not equate its presence with a demonstrated SSRF or origin bypass.

| Reported severity | Advisory                                                                                                                                               | Reported affected range |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------- |
| moderate          | [fast-uri vulnerable to URI scheme spoofing via percent-encoded scheme decoding](https://github.com/advisories/GHSA-w74x-v6f9-j3xg)                    | `>=3.0.0 <3.1.9`        |
| low               | [fast-uri vulnerable to improper path equivalence in relative reference normalization](https://github.com/advisories/GHSA-xhq7-xmqj-769h)              | `>=3.0.0 <3.1.9`        |
| moderate          | [fast-uri vulnerable to host confusion via unchecked WHATWG host canonicalization](https://github.com/advisories/GHSA-wjr9-j795-jxcr)                  | `>=3.1.3 <3.1.9`        |
| low               | [fast-uri vulnerable to scheme injection via an unescaped first-segment colon in suffix references](https://github.com/advisories/GHSA-333x-w4r6-6crp) | `>=3.0.0 <3.1.9`        |

### hono

- Locked: `4.13.7`.
- Triage: The reported flaw requires Hono serveStatic with protected static prefixes. This app serves public assets through the Cloudflare assets binding and does not use that middleware in the reviewed server path. No matching exploit path established; update the supported dependency after approval rather than report an authentication bypass here.

| Reported severity | Advisory                                                                                                                                                       | Reported affected range |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| moderate          | [Hono: serveStatic decodes the request path a second time, leading to bypass of middleware on static paths](https://github.com/advisories/GHSA-5r4p-p66f-jhc7) | `>=4.12.4 <4.13.11`     |

### http-cache-semantics

- Locked: `4.2.0`.
- Triage: Transitive cache utility. Verify which updater/build/runtime consumers use it and whether a cache is shared across users. Private API no-store responses reduce the intended caching surface.

| Reported severity | Advisory                                                                                                                              | Reported affected range |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| high              | [http-cache-semantics max-stale handling can disclose cross-user cached responses](https://github.com/advisories/GHSA-ch52-4w7c-c8xp) | `<=4.2.0`               |

### next

- Locked: `16.3.4`.
- Triage: The website is a Next.js static export (`output: "export"`) deployed as Worker static assets, not `next start`. images.unoptimized is enabled; inspected source has no ImageResponse endpoint, Server Actions or use-cache functions. The critical Next.js image/cache advisories therefore have no established route here. Some Next APIs and transitive dependencies still exist: inspect actual production imports before closing findings. Updating next alone does not prove the exported client bundle is patched.

| Reported severity | Advisory                                                                                                                                                                             | Reported affected range |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------- |
| high              | [Next.js has Server-Side Request Forgery in Image Optimization](https://github.com/advisories/GHSA-cjq9-62q9-8jv4)                                                                   | `>=16.0.0 <16.3.8`      |
| critical          | [Next.js: Remote Code Execution in next/og ImageResponse](https://github.com/advisories/GHSA-vcvr-r3jv-pc5j)                                                                         | `>=16.2.0 <16.3.6`      |
| moderate          | [Next.js has information disclosure in App Router metadata image routes via dynamicParams bypass](https://github.com/advisories/GHSA-f87g-xv8r-7p7x)                                 | `>=16.0.0 <16.3.8`      |
| moderate          | [Next.js has cache poisoning in SSG/ISR rendering that leads to cross-user content substitution and persistent denial of service](https://github.com/advisories/GHSA-mcj8-r9mp-w47p) | `>=16.0.0 <16.3.8`      |
| moderate          | [Next.js: Pending use cache fill can leak Draft Mode content into regular responses and persisted pages](https://github.com/advisories/GHSA-3w37-wq28-93x7)                          | `>=16.3.0 <16.3.8`      |
| moderate          | [Next.js has cache poisoning of SSG and ISR pages in self-hosted applications](https://github.com/advisories/GHSA-4jqv-mc3x-m676)                                                    | `>=16.0.0 <16.3.8`      |
| low               | [Next.js has information disclosure in development server's Model Context Protocol endpoint](https://github.com/advisories/GHSA-39w2-rjm5-chcv)                                      | `>=16.0.0 <16.3.8`      |
| moderate          | [next.js cache leak across root param values in nested 'use cache' functions](https://github.com/advisories/GHSA-h694-7cp9-m8p3)                                                     | `>=16.3.0 <16.3.8`      |
| high              | [Next.js: Denial of Service in App Router using Server Actions](https://github.com/advisories/GHSA-p3m5-59mp-jv5r)                                                                   | `>=16.0.0 <=16.4.0`     |
| critical          | [Next.js: Unauthenticated Remote Code Execution in Image Optimization API when SVG files are used](https://github.com/advisories/GHSA-2464-fhr4-w9xw)                                | `>=16.0.0 <=16.4.0`     |
| critical          | [Next.js: Unauthenticated Remote Code Execution in use cache functions returning typed arrays](https://github.com/advisories/GHSA-673q-mjm6-r5xr)                                    | `>=16.0.0 <=16.4.0`     |

### satori

- Locked: `0.16.0`.
- Triage: Present through the image/OG toolchain. No inspected user-supplied SVG/OG generation endpoint; runtime reachability remains to be checked. Keep untrusted SVG/image generation excluded until triaged.

| Reported severity | Advisory                                                                                        | Reported affected range |
| ----------------- | ----------------------------------------------------------------------------------------------- | ----------------------- |
| moderate          | [Satori-generated SVG has improper escaping](https://github.com/advisories/GHSA-wx4j-mvgx-mqwp) | `>=0.0.27 <0.33.5`      |

### sharp

- Locked: `0.35.3`.
- Triage: The root package override pins 0.35.3 even where a dependency requests a newer range. Used for asset/icon tooling; the website disables runtime image optimization. Review native-library advisories and build inputs, then adjust the override as part of an approved security update. The Next maintainer identifies sharp 0.35.5 as the image-library mitigation for its SVG advisory; that is an advisory floor, not a claim about the latest release.

| Reported severity | Advisory                                                                                                                            | Reported affected range |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| high              | [sharp: Vulnerabilities in libheif: GHSA-g89c-p67h-r497 and GHSA-2jg2-4ch7-h545](https://github.com/advisories/GHSA-rgj7-g3m4-5g8c) | `<0.35.4`               |
| high              | [sharp : Vulnerability in librsvg dependency CVE-2026-96889](https://github.com/advisories/GHSA-wq5f-xc86-pv6w)                     | `<0.35.5`               |

### source-map-js

- Locked: `1.2.1`.
- Triage: Transitive build/debug mapping utility. Production source-map parsing from attacker input is not established; development/tooling exposure needs triage.

| Reported severity | Advisory                                                                                                                                          | Reported affected range |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| high              | [source-map-js allows event-loop denial of service through indexed source-map section offsets](https://github.com/advisories/GHSA-68fv-2mgg-jv7q) | `>=1.0.0 <1.2.2`        |

### undici

- Locked: `7.30.1; @electron/get: 7.29.1; miniflare: 7.29.0; node-gyp: 6.28.1`.
- Triage: The root 7.30.1 is outside the listed vulnerable ranges, but older nested copies remain under @electron/get, miniflare and node-gyp. Do not report every row as an exposure of Worker fetch: Cloudflare supplies its own runtime fetch, and these known nested paths are toolchain paths. Review each copy's affected API usage and update its owning dependency after approval.

| Reported severity | Advisory                                                                                                                                                      | Reported affected range                |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| moderate          | [undici vulnerable to Denial of Service via unhandled error in WebSocket permessage-deflate decompression](https://github.com/advisories/GHSA-3wwx-pv8p-q78v) | `>=7.28.0 <7.29.1`                     |
| moderate          | [undici vulnerable to Denial of Service via orphaned RetryHandler response body](https://github.com/advisories/GHSA-pmjh-fq2x-6v4x)                           | `>=7.11.0 <7.29.1`                     |
| low               | [undici vulnerable to downstream response splitting via retry interceptor](https://github.com/advisories/GHSA-r53p-7pc4-xj5r)                                 | `>=7.0.0 <7.29.1`                      |
| high              | [undici vulnerable to Denial of Service via unrequested WebSocket subprotocol](https://github.com/advisories/GHSA-rfgv-xxqx-mfg5)                             | `>=7.0.0 <7.29.1`                      |
| moderate          | [undici vulnerable to Denial of Service via unbounded decompression of compressed responses](https://github.com/advisories/GHSA-3xpg-4rpp-hhhm)               | `>=7.15.0 <7.29.1`                     |
| moderate          | [undici vulnerable to cross-user cookie disclosure via Set-Cookie caching in shared caches](https://github.com/advisories/GHSA-2jfj-6hjv-fm6j)                | `>=7.0.0 <7.29.1`                      |
| low               | [undici vulnerable to response truncation via oversized chunked responses in the dump interceptor](https://github.com/advisories/GHSA-2gqq-gqf2-x968)         | `>=7.1.0 <7.29.1`                      |
| high              | [undici vulnerable to TLS certificate validation bypass via dropped connect options in BalancedPool](https://github.com/advisories/GHSA-w293-vg96-wgc3)       | `>=7.24.1 <7.29.1`                     |
| low               | [undici vulnerable to caching and replay of unsafe HTTP method responses](https://github.com/advisories/GHSA-8436-99hf-9mmv)                                  | `>=7.0.0 <7.29.1`                      |
| moderate          | [undici vulnerable to Denial of Service via WebSocketStream unclean close](https://github.com/advisories/GHSA-rx4f-c7p8-82vq)                                 | `>=7.0.0 <7.29.1`                      |
| moderate          | [undici vulnerable to Denial of Service via unbounded memory in the EventSource parser](https://github.com/advisories/GHSA-4qv8-2p9j-2685)                    | `>=7.0.0 <7.30.1`; `>=6.5.0 <6.29.1`   |
| moderate          | [undici vulnerable to Subresource Integrity bypass via non-lowercase algorithm tokens](https://github.com/advisories/GHSA-f72v-6w45-q472)                     | `>=7.15.0 <7.30.1`                     |
| high              | [undici vulnerable to Denial of Service via unhandled error on excessive content-encodings](https://github.com/advisories/GHSA-xjj6-f33q-929c)                | `>=7.18.0 <7.30.1`; `>=6.23.0 <6.29.1` |
| high              | [undici vulnerable to cache poisoning and cross-user disclosure via cross-origin redirects](https://github.com/advisories/GHSA-4w7w-5xrc-9h26)                | `>=7.0.0 <7.30.1`                      |
| high              | [undici vulnerable to TLS certificate validation bypass via dropped tls options in Agent](https://github.com/advisories/GHSA-2m5v-pch6-74hx)                  | `>=7.0.0 <7.30.1`; `>=4.0.0 <6.29.1`   |
| high              | [undici vulnerable to Denial of Service via TLS 1.2 certificate-changing renegotiation](https://github.com/advisories/GHSA-qrxm-fqhp-jwvm)                    | `>=7.0.0 <7.30.1`; `>=4.2.1 <6.29.1`   |
| moderate          | [undici WebSocket client vulnerable to Denial of Service via unbounded automatic PONG buffering](https://github.com/advisories/GHSA-9fm3-97px-rjf6)           | `>=7.0.0 <7.30.1`; `>=5.15.0 <6.29.1`  |
| moderate          | [undici vulnerable to Denial of Service via unhandled exception in the decompress interceptor](https://github.com/advisories/GHSA-55wc-3pg8-jfw6)             | `>=7.15.0 <7.30.1`                     |

### uuid

- Locked: `7.0.3`.
- Triage: Transitive utility. The advisory concerns caller-supplied buffers in particular versions/functions. App-owned ID generation uses crypto.randomUUID; no matching direct app call established.

| Reported severity | Advisory                                                                                                                | Reported affected range |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| moderate          | [uuid: Missing buffer bounds check in v3/v5/v6 when buf is provided](https://github.com/advisories/GHSA-w5hq-g745-h8pq) | `<11.1.1`               |

### vite

- Locked: `8.2.2`.
- Triage: Development/build server dependency. Local binding is the default; KC_DEV_LAN can expose it to the LAN. These warnings do not automatically describe deployed static output. Patch supported tooling after approval and keep dev servers private.

| Reported severity | Advisory                                                                                                                                                              | Reported affected range |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| low               | [Vite: Cross origin script execution through Vite custom middleware](https://github.com/advisories/GHSA-9jrq-w75r-8gcw)                                               | `>=8.2.0 <=8.2.3`       |
| moderate          | [Vite: Files outside server.fs.allow could be served when project paths match system paths on non-Windows machine](https://github.com/advisories/GHSA-rq7h-c2jc-7f22) | `>=8.2.0 <=8.2.3`       |
| moderate          | [launch-editor: escapeCmdArgs() omits % escaping on Windows](https://github.com/advisories/GHSA-698v-4r3x-3vcv)                                                       | `>=8.2.0 <=8.2.3`       |
| moderate          | [launch-editor: Editor CLI flag misinterpretation causing arbitrary command execution for some editors](https://github.com/advisories/GHSA-r825-w8mm-5pxw)            | `>=8.2.0 <=8.2.3`       |
| high              | [launch-editor: fs.existsSync() existence check can be bypassed on Windows](https://github.com/advisories/GHSA-587h-7wmj-h5pm)                                        | `>=8.2.0 <=8.2.3`       |
| moderate          | [Vite: First 4 bytes of files outside of server.fs setting is exposed by ?vite-wasm-instance](https://github.com/advisories/GHSA-vfpm-58rq-9qcg)                      | `>=8.2.0 <=8.2.3`       |

### zod

- Locked: `4.6.5`.
- Triage: Used at API boundaries. The maintainer patch confirms that existing collection bounds were checked after element parsing. An early request byte limit is also needed; prioritize the dependency patch and S19 together. No memory-exhaustion payload was executed. Confirm release inclusion and compatibility before selecting an exact update.

| Reported severity | Advisory                                                                                                                       | Reported affected range |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------ | ----------------------- |
| high              | [Zod can exhaust memory while validating oversized constrained collections](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) | `<4.6.6`                |

## Proposed acceptance after approval

- Update the smallest compatible supported dependency set, including nested toolchain owners and the sharp override; rerun the audit and document any accepted non-reachable findings with evidence.
- Typecheck/lint affected workspaces, test actual auth and stock behavior, and run release gates/native builds for shipped runtime changes. Verify production website output from the static export and its deployed `_headers` rather than assuming upstream Next.js runtime behavior.
- A dependency result with no advisory matches is not proof that authorization, rate limits or recovery are correct. Keep the code findings in the main review in scope.
