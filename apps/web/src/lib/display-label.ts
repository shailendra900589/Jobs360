const demoSuffix = /\s*(?:\[demo\]|\(demo\))\s*$/i;

export function displayLabel(value: string | null | undefined): string {
  return (value ?? '').replace(demoSuffix, '').trim();
}

const seededDemoCandidateNames = new Set(['Ravi Kumar [DEMO]', 'Priya Sharma [DEMO]']);

export function displayCandidateName(value: string | null | undefined): string {
  const name = (value ?? '').trim();
  return seededDemoCandidateNames.has(name) ? displayLabel(name) : name;
}

export function isDemoLabel(...values: (string | null | undefined)[]): boolean {
  return values.some((value) => demoSuffix.test(value ?? ''));
}

