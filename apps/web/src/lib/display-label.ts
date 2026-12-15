const demoSuffix = /\s*(?:\[demo\]|\(demo\))\s*$/i;

export function displayLabel(value: string | null | undefined): string {
  return (value ?? '').replace(demoSuffix, '').trim();
}

export function isDemoLabel(...values: (string | null | undefined)[]): boolean {
  return values.some((value) => demoSuffix.test(value ?? ''));
}

