import type {
  PolicyResource,
  ReportViolation,
  ResourceValidationArgs,
  ResourceValidationPolicy,
  StackValidationPolicy,
} from "@pulumi/policy";

/**
 * Abbreviations and the words to spell them out as. They come from the defaults of the `unicorn/name-replacements` ESLint
 * rule (formerly `prevent-abbreviations`), limited to words that show up in infrastructure names:
 * https://github.com/sindresorhus/eslint-plugin-unicorn/blob/main/docs/rules/name-replacements.md
 */
export const defaultAbbreviationReplacements: Readonly<Record<string, readonly string[]>> = {
  cfg: ["config"],
  cmd: ["command"],
  conf: ["config"],
  db: ["database"],
  dest: ["destination"],
  dev: ["development"],
  dir: ["directory", "direction"],
  dirs: ["directories"],
  dist: ["distribution"],
  doc: ["document"],
  docs: ["documentation", "documents"],
  dst: ["destination", "distribution"],
  env: ["environment"],
  envs: ["environments"],
  lib: ["library"],
  msg: ["message"],
  param: ["parameter"],
  params: ["parameters"],
  perf: ["performance"],
  pkg: ["package"],
  prev: ["previous"],
  prod: ["production"],
  src: ["source"],
  temp: ["temporary"],
  tmp: ["temporary"],
  util: ["utility"],
  utils: ["utilities"],
  ver: ["version"],
};

export type AbbreviationOptions = {
  /** Whole names to leave alone, such as a stack name that can’t change. */
  allowList?: readonly string[];
  /** Whether `replacements` adds to `defaultAbbreviationReplacements` (the default) or replaces it. */
  extendDefaultReplacements?: boolean;
  /** Abbreviations to add or change, each mapped to its replacements, or to `false` to allow it. */
  replacements?: Readonly<Record<string, readonly string[] | false>>;
};

export type ResourceAbbreviationOptions = AbbreviationOptions & {
  /** Resource types to skip, such as `aws:secretsmanager:Secret`. */
  ignoreTypeList?: readonly string[];
};

export type Abbreviation = {
  abbreviation: string;
  replacements: readonly string[];
};

export type Tag = {
  key: string;
  value: string;
};

/** Where a run of letters and digits splits into words: camel-case humps, acronyms and letter-to-digit boundaries. */
const wordBoundaryPattern = /(?<=[\da-z])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])|(?<=[A-Za-z])(?=\d)/v;

/**
 * Splits a name into lowercase words at punctuation, camel-case humps, acronyms and letter-to-digit boundaries, so
 * `dev-jdoe`, `cui.dev`, `prodCluster`, `DBInstance` and `dev2` each contain an abbreviation.
 */
export const splitWords = (value: string): string[] =>
  value
    .split(/[^\dA-Za-z]+/v)
    .flatMap((run) => run.split(wordBoundaryPattern))
    .filter((word) => word !== "")
    .map((word) => word.toLowerCase());

/** Combines `defaultAbbreviationReplacements` with the configured replacements, keyed by lowercase abbreviation. */
export const resolveReplacements = ({
  extendDefaultReplacements = true,
  replacements = {},
}: AbbreviationOptions = {}): ReadonlyMap<string, readonly string[]> => {
  const resolvedReplacements = new Map(
    extendDefaultReplacements ? Object.entries(defaultAbbreviationReplacements) : [],
  );

  for (const [abbreviation, abbreviationReplacements] of Object.entries(replacements)) {
    if (abbreviationReplacements === false) {
      resolvedReplacements.delete(abbreviation.toLowerCase());
    } else {
      resolvedReplacements.set(abbreviation.toLowerCase(), abbreviationReplacements);
    }
  }

  return resolvedReplacements;
};

/**
 * Creates a function that finds the abbreviations a name uses as whole words, in order and once each, so `devops`,
 * `development` and `product` don’t match. Names in `allowList` have none.
 */
export const createAbbreviationFinder = (options: AbbreviationOptions = {}) => {
  const allowList = new Set(options.allowList);
  const replacements = resolveReplacements(options);

  return (value: string): Abbreviation[] => {
    if (allowList.has(value)) {
      return [];
    }

    return [...new Set(splitWords(value))].flatMap((word) => {
      const wordReplacements = replacements.get(word);

      return wordReplacements === undefined ? [] : [{ abbreviation: word, replacements: wordReplacements }];
    });
  };
};

/** Writes a replacement in an abbreviation’s case: `prod` → `production`, `Prod` → `Production`, `PROD` → `PRODUCTION`. */
const matchCase = (abbreviation: string, replacement: string, isUpperCaseRun: boolean) => {
  if (isUpperCaseRun) {
    return replacement.toUpperCase();
  }

  if (/^[A-Z]/v.test(abbreviation)) {
    return `${replacement.charAt(0).toUpperCase()}${replacement.slice(1)}`;
  }

  return replacement;
};

/**
 * Creates a function that spells out the abbreviations in a name that have exactly one replacement, keeping the name’s
 * case and punctuation, so `frontier-eks-prod` becomes `frontier-eks-production` and `DBInstance` becomes
 * `DatabaseInstance`. Abbreviations with more than one replacement, such as `dir`, stay as they are, and so do names in
 * `allowList`.
 */
export const createAbbreviationReplacer = (options: AbbreviationOptions = {}) => {
  const allowList = new Set(options.allowList);
  const replacements = resolveReplacements(options);

  return (value: string): string => {
    if (allowList.has(value)) {
      return value;
    }

    return value.replaceAll(/[\dA-Za-z]+/gv, (run) => {
      const isUpperCaseRun = run === run.toUpperCase() && run !== run.toLowerCase();

      return run
        .split(wordBoundaryPattern)
        .map((word) => {
          const [replacement, ...otherReplacements] = replacements.get(word.toLowerCase()) ?? [];

          return replacement === undefined || otherReplacements.length > 0
            ? word
            : matchCase(word, replacement, isUpperCaseRun);
        })
        .join("");
    });
  };
};

/** Quotes replacements as a list, such as `“directory” or “direction”`. */
export const formatReplacements = (replacements: readonly string[]) =>
  new Intl.ListFormat("en", { type: "disjunction" }).format(
    replacements.map((replacement) => `“${replacement}”`),
  );

/**
 * Reads the stack name from a Pulumi URN (`urn:pulumi:<stack>::<project>::…`). Resources found by Insights scans have
 * `urn:insights:` URNs and no stack, so they return `undefined`.
 */
export const getStackName = (urn: string): string | undefined => {
  const prefix = "urn:pulumi:";

  if (!urn.startsWith(prefix)) {
    return undefined;
  }

  const [stackName] = urn.slice(prefix.length).split("::");

  return stackName === "" ? undefined : stackName;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Provider resources receive object settings as JSON strings, such as `defaultTags: '{"tags":{…}}'`, so decode those. */
const readObject = (value: unknown): Record<string, unknown> | undefined => {
  if (typeof value === "string") {
    try {
      const decodedValue: unknown = JSON.parse(value);

      return isRecord(decodedValue) ? decodedValue : undefined;
    } catch {
      return undefined;
    }
  }

  return isRecord(value) ? value : undefined;
};

/**
 * Reads tags in either shape Pulumi providers use: a map (`{ Environment: "prod" }`) or a list of key-value pairs
 * (`[{ key: "Environment", value: "prod" }]`).
 */
const readTagList = (tags: unknown): Tag[] => {
  if (Array.isArray(tags)) {
    return tags.flatMap((tag: unknown) => {
      if (!isRecord(tag)) {
        return [];
      }

      const key = tag.key ?? tag.Key;
      const value = tag.value ?? tag.Value;

      return typeof key === "string" && typeof value === "string" ? [{ key, value }] : [];
    });
  }

  if (isRecord(tags)) {
    return Object.entries(tags).flatMap(([key, value]) =>
      typeof value === "string" ? [{ key, value }] : [],
    );
  }

  return [];
};

/**
 * Reads the tags and labels on a resource’s properties: `tags` (AWS, Azure), `labels` (Google Cloud), `metadata.labels`
 * (Kubernetes) and `defaultTags.tags` (AWS providers). `tagsAll` is skipped because it repeats `tags`.
 */
export const readTags = (properties: Record<string, unknown>): Tag[] =>
  [
    properties.tags,
    properties.labels,
    readObject(properties.metadata)?.labels,
    readObject(properties.defaultTags)?.tags,
  ].flatMap((tags) => readTagList(tags));

type TagRewrite = (tag: Tag) => Tag;

/**
 * Rewrites a tag in a list of key-value pairs, keeping its other properties, and adds its new key to `takenKeys`. A key
 * isn’t renamed when the new key is already taken.
 */
const rewriteTagPair = (tag: unknown, rewrite: TagRewrite, takenKeys: Set<string>): unknown => {
  if (!isRecord(tag)) {
    return tag;
  }

  const keyProperty = typeof tag.key === "string" ? "key" : "Key";
  const valueProperty = typeof tag.value === "string" ? "value" : "Value";
  const key = tag[keyProperty];
  const value = tag[valueProperty];

  if (typeof key !== "string" || typeof value !== "string") {
    return tag;
  }

  const rewrittenTag = rewrite({ key, value });
  const rewrittenKey = rewrittenTag.key !== key && takenKeys.has(rewrittenTag.key) ? key : rewrittenTag.key;

  if (rewrittenKey === key && rewrittenTag.value === value) {
    return tag;
  }

  takenKeys.add(rewrittenKey);

  return { ...tag, [keyProperty]: rewrittenKey, [valueProperty]: rewrittenTag.value };
};

/**
 * Rewrites tags in either shape Pulumi providers use, or returns `undefined` when nothing changes. A key isn’t renamed
 * when the new key is already taken.
 */
const rewriteTagList = (tags: unknown, rewrite: TagRewrite): unknown => {
  if (Array.isArray(tags)) {
    // Copy the list once: during a policy run, each read of an element returns a new proxy, so they can’t be compared.
    const originalTags = [...(tags as unknown[])];
    const takenKeys = new Set(readTagList(originalTags).map(({ key }) => key));
    const rewrittenTags = originalTags.map((tag) => rewriteTagPair(tag, rewrite, takenKeys));

    return rewrittenTags.some((tag, index) => tag !== originalTags[index]) ? rewrittenTags : undefined;
  }

  if (isRecord(tags)) {
    const takenKeys = new Set(Object.keys(tags));
    let isChanged = false;
    const rewrittenTags: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(tags)) {
      if (typeof value === "string") {
        const rewrittenTag = rewrite({ key, value });
        const isKeyTaken =
          rewrittenTag.key !== key &&
          (takenKeys.has(rewrittenTag.key) || Object.hasOwn(rewrittenTags, rewrittenTag.key));
        const rewrittenKey = isKeyTaken ? key : rewrittenTag.key;

        isChanged ||= rewrittenKey !== key || rewrittenTag.value !== value;
        rewrittenTags[rewrittenKey] = rewrittenTag.value;
      } else {
        rewrittenTags[key] = value;
      }
    }

    return isChanged ? rewrittenTags : undefined;
  }

  return undefined;
};

/* eslint-disable no-param-reassign */
/**
 * Rewrites the tags and labels on a resource’s properties and reports whether anything changed. It changes the
 * properties in place, as Pulumi’s remediation examples do: copying them would read every property, and properties
 * that aren’t known yet during a preview throw when read.
 */
const rewriteTags = (properties: Record<string, unknown>, rewrite: TagRewrite): boolean => {
  let isChanged = false;
  const originalTags = properties.tags;
  const tags = rewriteTagList(originalTags, rewrite);

  if (tags !== undefined) {
    properties.tags = tags;
    isChanged = true;

    // AWS providers fill in `tagsAll` from `tags` and their default tags before policies run, and deploy it, so rebuild
    // it the same way: keep the entries that came from default tags and add the rewritten tags.
    const { tagsAll } = properties;

    if (isRecord(originalTags) && isRecord(tags) && isRecord(tagsAll)) {
      properties.tagsAll = {
        ...Object.fromEntries(Object.entries(tagsAll).filter(([key]) => !Object.hasOwn(originalTags, key))),
        ...tags,
      };
    }
  }

  const labels = rewriteTagList(properties.labels, rewrite);

  if (labels !== undefined) {
    properties.labels = labels;
    isChanged = true;
  }

  const { metadata } = properties;

  if (isRecord(metadata)) {
    const metadataLabels = rewriteTagList(metadata.labels, rewrite);

    if (metadataLabels !== undefined) {
      metadata.labels = metadataLabels;
      isChanged = true;
    }
  }

  const defaultTags = readObject(properties.defaultTags);
  const defaultTagList = defaultTags === undefined ? undefined : rewriteTagList(defaultTags.tags, rewrite);

  if (defaultTags !== undefined && defaultTagList !== undefined) {
    const rewrittenDefaultTags = { ...defaultTags, tags: defaultTagList };

    // Provider settings arrive as JSON strings, so send them back the same way.
    properties.defaultTags =
      typeof properties.defaultTags === "string"
        ? JSON.stringify(rewrittenDefaultTags)
        : rewrittenDefaultTags;
    isChanged = true;
  }

  return isChanged;
};
/* eslint-enable no-param-reassign */

const policyUrl =
  "https://github.com/spear-ai/citizen/tree/main/packages/pulumi-policy-pack#abbreviation-policies";

/** Checks that stack names spell out abbreviations, such as `development-jdoe` instead of `dev-jdoe`. */
export const createStackNameAbbreviationPolicy = (options: AbbreviationOptions = {}) => {
  const findAbbreviations = createAbbreviationFinder(options);

  return {
    description: "Checks that stack names spell out abbreviations, such as “development” instead of “dev”.",
    enforcementLevel: "advisory",
    name: "name-replacements-stack-name",
    remediationSteps:
      "Rename the stack with “pulumi stack rename”, spelling out each abbreviation, or add its name to the policy’s allowList.",
    url: policyUrl,
    validateStack(
      { resources }: { resources: readonly Pick<PolicyResource, "urn">[] },
      reportViolation: ReportViolation,
    ) {
      const stackName = resources.map(({ urn }) => getStackName(urn)).find((name) => name !== undefined);

      if (stackName === undefined) {
        return;
      }

      for (const { abbreviation, replacements } of findAbbreviations(stackName)) {
        reportViolation(
          `Stack “${stackName}” uses “${abbreviation}”; use ${formatReplacements(replacements)} instead.`,
        );
      }
    },
  } satisfies StackValidationPolicy;
};

/** Checks that resource names spell out abbreviations, such as `frontier-database` instead of `frontier-db`. */
export const createResourceNameAbbreviationPolicy = (options: ResourceAbbreviationOptions = {}) => {
  const { ignoreTypeList = [] } = options;
  const findAbbreviations = createAbbreviationFinder(options);

  return {
    description: "Checks that resource names spell out abbreviations, such as “database” instead of “db”.",
    enforcementLevel: "advisory",
    name: "name-replacements-resource-name",
    remediationSteps:
      "Rename the resource, spelling out each abbreviation, and give it an alias with its old name so Pulumi doesn’t replace it.",
    url: policyUrl,
    validateResource(
      { name, type, urn }: Pick<ResourceValidationArgs, "name" | "type" | "urn">,
      reportViolation: ReportViolation,
    ) {
      // The stack resource is named after the project and stack, and stack names have their own policy.
      if (type === "pulumi:pulumi:Stack" || ignoreTypeList.includes(type)) {
        return;
      }

      // Resources found by Insights scans are named after their cloud IDs, such as `vpc-0d6f57418eaf8861e`.
      if (!urn.startsWith("urn:pulumi:")) {
        return;
      }

      for (const { abbreviation, replacements } of findAbbreviations(name)) {
        reportViolation(
          `Resource name “${name}” uses “${abbreviation}”; use ${formatReplacements(replacements)} instead.`,
        );
      }
    },
  } satisfies ResourceValidationPolicy;
};

/** Checks that tag and label keys spell out abbreviations, such as `Environment` instead of `Env`. */
export const createTagKeyAbbreviationPolicy = (options: ResourceAbbreviationOptions = {}) => {
  const { ignoreTypeList = [] } = options;
  const findAbbreviations = createAbbreviationFinder(options);
  const replaceAbbreviations = createAbbreviationReplacer(options);

  return {
    description:
      "Checks that tag and label keys spell out abbreviations, such as “Environment” instead of “Env”.",
    enforcementLevel: "advisory",
    name: "name-replacements-tag-key",
    remediateResource({ props: properties, type }: Pick<ResourceValidationArgs, "props" | "type">) {
      const isChanged =
        !ignoreTypeList.includes(type) &&
        rewriteTags(properties, ({ key, value }) => ({ key: replaceAbbreviations(key), value }));

      return isChanged ? properties : undefined;
    },
    remediationSteps:
      "Rename the tag key, spelling out each abbreviation. At the “remediate” enforcement level, this policy renames keys whose abbreviations each have one replacement.",
    url: policyUrl,
    validateResource(
      { props: properties, type }: Pick<ResourceValidationArgs, "props" | "type">,
      reportViolation: ReportViolation,
    ) {
      if (ignoreTypeList.includes(type)) {
        return;
      }

      for (const { key } of readTags(properties)) {
        for (const { abbreviation, replacements } of findAbbreviations(key)) {
          reportViolation(
            `Tag key “${key}” uses “${abbreviation}”; use ${formatReplacements(replacements)} instead.`,
          );
        }
      }
    },
  } satisfies ResourceValidationPolicy;
};

/** Checks that tag and label values spell out abbreviations, such as `Environment: production` instead of `prod`. */
export const createTagValueAbbreviationPolicy = (options: ResourceAbbreviationOptions = {}) => {
  const { ignoreTypeList = [] } = options;
  const findAbbreviations = createAbbreviationFinder(options);
  const replaceAbbreviations = createAbbreviationReplacer(options);

  return {
    description:
      "Checks that tag and label values spell out abbreviations, such as “production” instead of “prod”.",
    enforcementLevel: "advisory",
    name: "name-replacements-tag-value",
    remediateResource({ props: properties, type }: Pick<ResourceValidationArgs, "props" | "type">) {
      const isChanged =
        !ignoreTypeList.includes(type) &&
        rewriteTags(properties, ({ key, value }) => ({ key, value: replaceAbbreviations(value) }));

      return isChanged ? properties : undefined;
    },
    remediationSteps:
      "Change the tag value, spelling out each abbreviation. At the “remediate” enforcement level, this policy rewrites values whose abbreviations each have one replacement.",
    url: policyUrl,
    validateResource(
      { props: properties, type }: Pick<ResourceValidationArgs, "props" | "type">,
      reportViolation: ReportViolation,
    ) {
      if (ignoreTypeList.includes(type)) {
        return;
      }

      for (const { key, value } of readTags(properties)) {
        for (const { abbreviation, replacements } of findAbbreviations(value)) {
          reportViolation(
            `Tag “${key}” is “${value}”, which uses “${abbreviation}”; use ${formatReplacements(replacements)} instead.`,
          );
        }
      }
    },
  } satisfies ResourceValidationPolicy;
};
