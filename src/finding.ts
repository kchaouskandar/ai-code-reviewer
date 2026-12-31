export type Severity = "high" | "medium" | "low";

export type Finding = {
  path: string;
  line: number;
  severity: Severity;
  title: string;
  explanation: string;
  source: "ai" | "secret-scan";
};
