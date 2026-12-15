/** Serializable operation outcome. Presentation code never evaluates authorization rules. */
export type OperationDecision =
  { allowed: true } | { allowed: false; reason: string };

/** A reusable contract for any resource's named operations. */
export type OperationDecisions<Operation extends string> = Record<
  Operation,
  OperationDecision
>;
