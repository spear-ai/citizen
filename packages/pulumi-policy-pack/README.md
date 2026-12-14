# @spear-ai/pulumi-policy-pack

A [Pulumi Policy Pack](https://www.pulumi.com/docs/guides/crossguard/configuration).

## Abbreviation policies

Modeled on the [`unicorn/name-replacements`](https://github.com/sindresorhus/eslint-plugin-unicorn/blob/main/docs/rules/name-replacements.md) ESLint rule (formerly `prevent-abbreviations`), these policies flag abbreviations such as “dev”, “prod” and “db” and suggest the words to use instead:

| Policy                            | Checks               |
| --------------------------------- | -------------------- |
| `name-replacements-stack-name`    | Stack names          |
| `name-replacements-resource-name` | Resource names       |
| `name-replacements-tag-key`       | Tag and label keys   |
| `name-replacements-tag-value`     | Tag and label values |

Each policy is advisory by default and has its own enforcement level, so they can be tightened one at a time:

```ts
import { PolicyPack } from "@pulumi/policy";
import {
  createResourceNameAbbreviationPolicy,
  createStackNameAbbreviationPolicy,
} from "@spear-ai/pulumi-policy-pack/abbreviation-policies";

new PolicyPack("spear-ai", {
  policies: [
    createStackNameAbbreviationPolicy({ allowList: ["dev-jdoe"] }),
    {
      ...createResourceNameAbbreviationPolicy({ replacements: { db: false, mgmt: ["management"] } }),
      enforcementLevel: "mandatory",
    },
  ],
});
```

### Remediations

The tag key and tag value policies can also fix what they flag. At the `remediate` enforcement level, they rewrite tags and labels before Pulumi deploys them, spelling out each abbreviation that has exactly one replacement and keeping its case: `Env` becomes `Environment`, and `prod` becomes `production`. A key isn’t renamed when the new key is already taken.

```ts
new PolicyPack("spear-ai", {
  policies: [{ ...createTagValueAbbreviationPolicy(), enforcementLevel: "remediate" }],
});
```

Things to know before turning them on:

- Remediations change what gets deployed, not the program, so the code keeps the abbreviation until someone fixes it.
- After remediating, Pulumi validates again and reports what’s left, such as “dir” (“directory” or “direction”), as a mandatory violation.
- Pulumi can only change a resource’s properties, so the stack name and resource name policies can’t remediate. At the `remediate` level, Pulumi treats them as `mandatory`, so set `remediate` per policy rather than for the whole pack.

Options:

- `replacements`: abbreviations to add or change, each mapped to its replacements, or to `false` to allow it.
- `extendDefaultReplacements`: `false` to start from an empty list instead of `defaultAbbreviationReplacements`.
- `allowList`: whole names to skip.
- `ignoreTypeList`: resource types to skip (resource name and tag policies only).
