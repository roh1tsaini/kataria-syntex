import { useId, type CSSProperties } from "react";
import { Check } from "lucide-react";
import { hapticTap, supportsHaptics } from "@/lib/platform";
import { SettingsGroup, SettingsRow } from "@/ui/components/settings-group";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";
import { Stepper } from "@/ui/components/ui/stepper";
import { Switch } from "@/ui/components/ui/switch";
import { THEME_OPTIONS } from "@/ui/components/ui/theme-select";
import { SKINS, useHapticsEnabled, useTheme } from "@/ui/hooks/use-theme";
import {
  CONTRAST_STEP,
  MAX_CONTRAST,
  MAX_TEXT_SIZE,
  MIN_CONTRAST,
  MIN_TEXT_SIZE,
  TEXT_SIZE_STEP,
  setHapticsEnabled,
} from "@/ui/lib/appearance";
import { useLiveReducedMotion } from "@/ui/lib/motion";
import "./appearance-settings.css";

const formatPercent = (value: number) => `${value}%`;

/** Color mode as one segmented choice. */
function ModeChoice({ labelledBy }: { labelledBy: string }) {
  const { preference, setTheme } = useTheme();
  return (
    <SlidingChoiceGroup
      role="radiogroup"
      aria-labelledby={labelledBy}
      className="segmented-choice mode-options"
    >
      {THEME_OPTIONS.map(({ value, label, icon: Icon }) => (
        <label key={value} className="mode-option" data-choice-item="">
          <input
            type="radio"
            name="appearance-mode"
            value={value}
            checked={preference === value}
            onChange={() => setTheme(value)}
            className="sr-only"
          />
          <SlidingChoiceIndicator active={preference === value} />
          <Icon aria-hidden />
          <span>{label}</span>
        </label>
      ))}
    </SlidingChoiceGroup>
  );
}

/** The accent colors; the chosen one carries a ring and a tick. */
function AccentChoice({ labelledBy }: { labelledBy: string }) {
  const { skin, setSkin } = useTheme();
  return (
    <div
      role="radiogroup"
      aria-labelledby={labelledBy}
      className="color-discs"
      style={{ "--disc-count": SKINS.length } as CSSProperties}
    >
      {SKINS.map((option) => (
        <label
          key={option.value}
          className="color-disc-option"
          title={option.label}
        >
          <input
            type="radio"
            name="appearance-skin"
            value={option.value}
            aria-label={option.label}
            checked={skin === option.value}
            onChange={() => setSkin(option.value)}
            className="sr-only"
          />
          <span
            className="color-disc"
            aria-hidden="true"
            data-skin={option.value}
          >
            {skin === option.value && <Check />}
          </span>
        </label>
      ))}
    </div>
  );
}

/** Settings, Appearance: one card holds the whole look. The accent and the
 *  contrast feed the same color layer in globals.css, so every combination
 *  stays one family. */
export function AppearanceSettings() {
  const { skin, textSize, setTextSize, contrast, setContrast } = useTheme();
  const modeId = useId();
  const accentId = useId();
  return (
    <SettingsGroup title="Theme">
      <SettingsRow
        id="setting-color-mode"
        label="Color mode"
        labelId={modeId}
        stack
      >
        <ModeChoice labelledBy={modeId} />
      </SettingsRow>
      <SettingsRow
        id="setting-theme"
        label="Accent"
        labelId={accentId}
        hint={SKINS.find((option) => option.value === skin)?.label}
      >
        <AccentChoice labelledBy={accentId} />
      </SettingsRow>
      <SettingsRow id="setting-contrast" label="Contrast">
        <Stepper
          label="Contrast"
          value={contrast}
          min={MIN_CONTRAST}
          max={MAX_CONTRAST}
          step={CONTRAST_STEP}
          format={formatPercent}
          onChange={setContrast}
        />
      </SettingsRow>
      <SettingsRow id="setting-text-size" label="Text size">
        <Stepper
          label="Text size"
          value={textSize}
          min={MIN_TEXT_SIZE}
          max={MAX_TEXT_SIZE}
          step={TEXT_SIZE_STEP}
          onChange={setTextSize}
        />
      </SettingsRow>
    </SettingsGroup>
  );
}

/** Light vibration on taps, scans and alerts. A host without vibration gets a
 *  disabled switch and a plain note, so the setting never advertises feedback
 *  that cannot fire. */
export function HapticSettings() {
  const hapticsEnabled = useHapticsEnabled();
  const reducedMotion = useLiveReducedMotion();
  const supported = supportsHaptics();
  const labelId = useId();
  return (
    <SettingsRow
      id="setting-haptics"
      label="Haptic feedback"
      labelId={labelId}
      hint={
        !supported
          ? "Not available in this browser or device."
          : reducedMotion
            ? "Light taps pause while the device asks for reduced motion; alerts still vibrate."
            : "Vibrates on taps, scans and alerts."
      }
    >
      <Switch
        aria-labelledby={labelId}
        checked={supported && hapticsEnabled}
        disabled={!supported}
        onCheckedChange={(next) => {
          setHapticsEnabled(next);
          if (next) hapticTap();
        }}
      />
    </SettingsRow>
  );
}
