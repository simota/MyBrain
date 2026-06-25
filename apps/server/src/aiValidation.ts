import { Ajv2020, type ValidateFunction } from "ajv/dist/2020.js";
import { aiV1Schemas } from "./schemas.js";
import type {
  AIHypothesisResponse,
  AIMapResponse,
  AIValidationResponse
} from "./types.js";

interface Valid<T> {
  ok: true;
  value: T;
}

interface Invalid {
  ok: false;
  error_code: "AI_OUTPUT_INVALID";
}

type AIOutputByKind = {
  map: AIMapResponse;
  hypothesis: AIHypothesisResponse;
  validation: AIValidationResponse;
};

const ajv = new Ajv2020({ allErrors: true, strict: true });

const validators: { [K in keyof AIOutputByKind]: ValidateFunction<AIOutputByKind[K]> } = {
  map: ajv.compile<AIMapResponse>(aiV1Schemas.map),
  hypothesis: ajv.compile<AIHypothesisResponse>(aiV1Schemas.hypothesis),
  validation: ajv.compile<AIValidationResponse>(aiV1Schemas.validation)
};

export function validateAIOutput<K extends keyof AIOutputByKind>(
  kind: K,
  output: unknown
): Valid<AIOutputByKind[K]> | Invalid {
  const validate = validators[kind];
  if (validate(output)) {
    return { ok: true, value: output as AIOutputByKind[K] };
  }
  return { ok: false, error_code: "AI_OUTPUT_INVALID" };
}
