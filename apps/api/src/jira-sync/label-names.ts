const prefix = "kaneo-";
const labelName = /^[a-zA-Z0-9_-]{1,249}$/;

export function jiraManagedLabel(name: string) {
  return labelName.test(name) ? prefix + name : undefined;
}

export function jiraManagedLabelName(label: string) {
  const name = label.slice(prefix.length);
  return label.startsWith(prefix) && labelName.test(name) ? name : undefined;
}

export function canonicalJiraLabels(labels: Iterable<string>) {
  return JSON.stringify([...new Set(labels)].sort());
}

export function jiraLabelsFromKaneo(names: string[]) {
  return names.flatMap((name) => jiraManagedLabel(name) ?? []);
}

export function jiraLabelDelta(previous: string, next: string) {
  const before = new Set<string>(JSON.parse(previous));
  const after = new Set<string>(JSON.parse(next));
  return [
    ...[...before]
      .filter((name) => !after.has(name))
      .map((remove) => ({ remove })),
    ...[...after].filter((name) => !before.has(name)).map((add) => ({ add })),
  ];
}
