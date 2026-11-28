/**
 * Splits a reference number into the label to print before it and the full
 * text, leaving the label off when the number already starts with it
 * ("DO-412", not "DO DO-412").
 */
export function referenceLabel(
  label: string,
  value: string,
): { prefix: string; text: string } {
  const lead = value.slice(0, label.length);
  const next = value.charAt(label.length);
  const labelled =
    lead.toLowerCase() === label.toLowerCase() && !/[a-z]/i.test(next);
  return labelled
    ? { prefix: "", text: value }
    : { prefix: label, text: `${label} ${value}` };
}
