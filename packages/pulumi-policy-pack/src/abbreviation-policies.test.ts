import { describe, expect, test, vi } from "vitest";
import {
  createAbbreviationFinder,
  createAbbreviationReplacer,
  createResourceNameAbbreviationPolicy,
  createStackNameAbbreviationPolicy,
  createTagKeyAbbreviationPolicy,
  createTagValueAbbreviationPolicy,
  formatReplacements,
  getStackName,
  readTags,
  splitWords,
} from "./abbreviation-policies";

const createUrn = (stackName: string, type: string, name: string) =>
  `urn:pulumi:${stackName}::frontier-eks::${type}::${name}`;

describe("splitWords", () => {
  test("Should split at punctuation", () => {
    expect(splitWords("dev-jdoe")).toStrictEqual(["dev", "jdoe"]);
    expect(splitWords("cui.dev")).toStrictEqual(["cui", "dev"]);
    expect(splitWords("pg_bench/dev")).toStrictEqual(["pg", "bench", "dev"]);
  });

  test("Should split at camel-case humps and acronyms", () => {
    expect(splitWords("prodCluster")).toStrictEqual(["prod", "cluster"]);
    expect(splitWords("DBInstance")).toStrictEqual(["db", "instance"]);
    expect(splitWords("Env")).toStrictEqual(["env"]);
  });

  test("Should split between letters and digits", () => {
    expect(splitWords("dev2")).toStrictEqual(["dev", "2"]);
  });
});

describe("createAbbreviationFinder", () => {
  test("Should find abbreviations from the defaults", () => {
    expect(createAbbreviationFinder()("prod-db")).toStrictEqual([
      { abbreviation: "prod", replacements: ["production"] },
      { abbreviation: "db", replacements: ["database"] },
    ]);
  });

  test("Should only match whole words", () => {
    const findAbbreviations = createAbbreviationFinder();

    expect(findAbbreviations("devops")).toStrictEqual([]);
    expect(findAbbreviations("development")).toStrictEqual([]);
    expect(findAbbreviations("product-catalog")).toStrictEqual([]);
  });

  test("Should report each abbreviation once", () => {
    expect(createAbbreviationFinder()("dev-dev")).toStrictEqual([
      { abbreviation: "dev", replacements: ["development"] },
    ]);
  });

  test("Should add and change replacements", () => {
    const findAbbreviations = createAbbreviationFinder({
      replacements: { DB: ["datastore"], mgmt: ["management"] },
    });

    expect(findAbbreviations("mgmt-db")).toStrictEqual([
      { abbreviation: "mgmt", replacements: ["management"] },
      { abbreviation: "db", replacements: ["datastore"] },
    ]);
  });

  test("Should allow abbreviations set to false", () => {
    expect(createAbbreviationFinder({ replacements: { db: false } })("prod-db")).toStrictEqual([
      { abbreviation: "prod", replacements: ["production"] },
    ]);
  });

  test("Should skip the defaults when extendDefaultReplacements is false", () => {
    const findAbbreviations = createAbbreviationFinder({
      extendDefaultReplacements: false,
      replacements: { mgmt: ["management"] },
    });

    expect(findAbbreviations("prod-mgmt")).toStrictEqual([
      { abbreviation: "mgmt", replacements: ["management"] },
    ]);
  });

  test("Should skip names in allowList", () => {
    const findAbbreviations = createAbbreviationFinder({ allowList: ["dev-jdoe"] });

    expect(findAbbreviations("dev-jdoe")).toStrictEqual([]);
    expect(findAbbreviations("dev-jsmith")).toStrictEqual([
      { abbreviation: "dev", replacements: ["development"] },
    ]);
  });
});

describe("createAbbreviationReplacer", () => {
  test("Should spell out abbreviations and keep punctuation", () => {
    const replaceAbbreviations = createAbbreviationReplacer();

    expect(replaceAbbreviations("frontier-eks-prod")).toBe("frontier-eks-production");
    expect(replaceAbbreviations("cui.dev")).toBe("cui.development");
    expect(replaceAbbreviations("dev2")).toBe("development2");
  });

  test("Should keep the case of each abbreviation", () => {
    const replaceAbbreviations = createAbbreviationReplacer();

    expect(replaceAbbreviations("Env")).toBe("Environment");
    expect(replaceAbbreviations("prodCluster")).toBe("productionCluster");
    expect(replaceAbbreviations("DBInstance")).toBe("DatabaseInstance");
    expect(replaceAbbreviations("ENV_NAME")).toBe("ENVIRONMENT_NAME");
  });

  test("Should only replace whole words", () => {
    const replaceAbbreviations = createAbbreviationReplacer();

    expect(replaceAbbreviations("devops")).toBe("devops");
    expect(replaceAbbreviations("product")).toBe("product");
  });

  test("Should leave abbreviations with more than one replacement", () => {
    expect(createAbbreviationReplacer()("tmp-dir")).toBe("temporary-dir");
  });

  test("Should skip names in allowList and abbreviations set to false", () => {
    const replaceAbbreviations = createAbbreviationReplacer({
      allowList: ["dev-jdoe"],
      replacements: { db: false },
    });

    expect(replaceAbbreviations("dev-jdoe")).toBe("dev-jdoe");
    expect(replaceAbbreviations("prod-db")).toBe("production-db");
  });
});

describe("formatReplacements", () => {
  test("Should quote and list replacements", () => {
    expect(formatReplacements(["development"])).toBe("“development”");
    expect(formatReplacements(["directory", "direction"])).toBe("“directory” or “direction”");
  });
});

describe("getStackName", () => {
  test("Should read the stack name from a Pulumi URN", () => {
    expect(getStackName(createUrn("dev-jdoe", "aws:s3/bucket:Bucket", "logs"))).toBe("dev-jdoe");
  });

  test("Should return undefined for Insights URNs", () => {
    expect(getStackName("urn:insights:spear/us-east-1::aws::aws:ec2/vpc:Vpc::vpc-0123")).toBeUndefined();
  });
});

describe("readTags", () => {
  test("Should read tag maps and lists", () => {
    expect(readTags({ tags: { Env: "prod" } })).toStrictEqual([{ key: "Env", value: "prod" }]);
    expect(readTags({ tags: [{ key: "Env", value: "prod" }] })).toStrictEqual([
      { key: "Env", value: "prod" },
    ]);
    expect(readTags({ tags: [{ Key: "Env", Value: "prod" }] })).toStrictEqual([
      { key: "Env", value: "prod" },
    ]);
  });

  test("Should read labels, Kubernetes labels and provider default tags", () => {
    expect(readTags({ labels: { env: "dev" } })).toStrictEqual([{ key: "env", value: "dev" }]);
    expect(readTags({ metadata: { labels: { env: "dev" } } })).toStrictEqual([{ key: "env", value: "dev" }]);
    expect(readTags({ defaultTags: { tags: { Env: "dev" } } })).toStrictEqual([
      { key: "Env", value: "dev" },
    ]);
  });

  test("Should decode provider default tags sent as JSON", () => {
    expect(readTags({ defaultTags: '{"tags":{"Env":"dev"}}' })).toStrictEqual([
      { key: "Env", value: "dev" },
    ]);
    expect(readTags({ defaultTags: "{" })).toStrictEqual([]);
  });

  test("Should skip tagsAll and values that aren’t strings", () => {
    expect(readTags({ tags: { Count: 2 }, tagsAll: { Env: "prod" } })).toStrictEqual([]);
  });
});

describe("createStackNameAbbreviationPolicy", () => {
  test("Should report a stack name with an abbreviation once", () => {
    const reportViolation = vi.fn();

    createStackNameAbbreviationPolicy().validateStack(
      {
        resources: [
          { urn: createUrn("prod", "pulumi:pulumi:Stack", "frontier-eks-prod") },
          { urn: createUrn("prod", "aws:s3/bucket:Bucket", "logs") },
        ],
      },
      reportViolation,
    );

    expect(reportViolation.mock.calls).toStrictEqual([
      ["Stack “prod” uses “prod”; use “production” instead."],
    ]);
  });

  test("Should skip resources found by Insights scans", () => {
    const reportViolation = vi.fn();

    createStackNameAbbreviationPolicy().validateStack(
      { resources: [{ urn: "urn:insights:spear/us-east-1::aws::aws:ec2/vpc:Vpc::vpc-0123" }] },
      reportViolation,
    );

    expect(reportViolation).not.toHaveBeenCalled();
  });
});

describe("createResourceNameAbbreviationPolicy", () => {
  test("Should report a resource name with an abbreviation", () => {
    const reportViolation = vi.fn();

    createResourceNameAbbreviationPolicy().validateResource(
      {
        name: "frontier-db",
        type: "aws:rds/instance:Instance",
        urn: createUrn("production", "aws:rds/instance:Instance", "frontier-db"),
      },
      reportViolation,
    );

    expect(reportViolation.mock.calls).toStrictEqual([
      ["Resource name “frontier-db” uses “db”; use “database” instead."],
    ]);
  });

  test("Should skip the stack resource, ignored types and Insights resources", () => {
    const reportViolation = vi.fn();
    const policy = createResourceNameAbbreviationPolicy({ ignoreTypeList: ["aws:secretsmanager:Secret"] });

    policy.validateResource(
      {
        name: "frontier-eks-dev",
        type: "pulumi:pulumi:Stack",
        urn: createUrn("dev", "pulumi:pulumi:Stack", "frontier-eks-dev"),
      },
      reportViolation,
    );
    policy.validateResource(
      {
        name: "dev-password",
        type: "aws:secretsmanager:Secret",
        urn: createUrn("production", "aws:secretsmanager:Secret", "dev-password"),
      },
      reportViolation,
    );
    policy.validateResource(
      {
        name: "vpc-0123",
        type: "aws:ec2/vpc:Vpc",
        urn: "urn:insights:spear/us-east-1::aws::aws:ec2/vpc:Vpc::vpc-0123",
      },
      reportViolation,
    );

    expect(reportViolation).not.toHaveBeenCalled();
  });
});

describe("createTagKeyAbbreviationPolicy", () => {
  test("Should report a tag key with an abbreviation", () => {
    const reportViolation = vi.fn();

    createTagKeyAbbreviationPolicy().validateResource(
      { props: { tags: { Env: "production", Name: "frontier" } }, type: "aws:s3/bucket:Bucket" },
      reportViolation,
    );

    expect(reportViolation.mock.calls).toStrictEqual([
      ["Tag key “Env” uses “env”; use “environment” instead."],
    ]);
  });

  test("Should rename tag keys", () => {
    expect(
      createTagKeyAbbreviationPolicy().remediateResource({
        props: { bucket: "frontier", tags: { Env: "production", Name: "frontier" } },
        type: "aws:s3/bucket:Bucket",
      }),
    ).toStrictEqual({ bucket: "frontier", tags: { Environment: "production", Name: "frontier" } });
  });

  test("Should rebuild tagsAll from default tags and the renamed tags", () => {
    expect(
      createTagKeyAbbreviationPolicy().remediateResource({
        props: {
          tags: { Env: "production", Name: "frontier" },
          tagsAll: {
            Env: "production",
            Environment: "development",
            Name: "frontier",
            project: "frontier-eks",
          },
        },
        type: "aws:s3/bucket:Bucket",
      }),
    ).toStrictEqual({
      tags: { Environment: "production", Name: "frontier" },
      tagsAll: { Environment: "production", Name: "frontier", project: "frontier-eks" },
    });
  });

  test("Should rename keys in tag lists and keep their other properties", () => {
    expect(
      createTagKeyAbbreviationPolicy().remediateResource({
        props: { tags: [{ key: "Env", propagateAtLaunch: true, value: "production" }] },
        type: "aws:autoscaling/group:Group",
      }),
    ).toStrictEqual({ tags: [{ key: "Environment", propagateAtLaunch: true, value: "production" }] });

    expect(
      createTagKeyAbbreviationPolicy().remediateResource({
        props: { tags: [{ Key: "Env", Value: "production" }] },
        type: "aws-native:s3:Bucket",
      }),
    ).toStrictEqual({ tags: [{ Key: "Environment", Value: "production" }] });
  });

  test("Should keep a key when the new key is already taken", () => {
    expect(
      createTagKeyAbbreviationPolicy().remediateResource({
        props: { tags: { Env: "prod", Environment: "production" } },
        type: "aws:s3/bucket:Bucket",
      }),
    ).toBeUndefined();
  });

  test("Should change nothing for ignored types and keys without abbreviations", () => {
    expect(
      createTagKeyAbbreviationPolicy({ ignoreTypeList: ["aws:s3/bucket:Bucket"] }).remediateResource({
        props: { tags: { Env: "production" } },
        type: "aws:s3/bucket:Bucket",
      }),
    ).toBeUndefined();

    expect(
      createTagKeyAbbreviationPolicy().remediateResource({
        props: { tags: { Environment: "production" } },
        type: "aws:s3/bucket:Bucket",
      }),
    ).toBeUndefined();
  });
});

describe("createTagValueAbbreviationPolicy", () => {
  test("Should report a tag value with an abbreviation", () => {
    const reportViolation = vi.fn();

    createTagValueAbbreviationPolicy().validateResource(
      { props: { tags: { Environment: "prod", Name: "frontier" } }, type: "aws:s3/bucket:Bucket" },
      reportViolation,
    );

    expect(reportViolation.mock.calls).toStrictEqual([
      ["Tag “Environment” is “prod”, which uses “prod”; use “production” instead."],
    ]);
  });

  test("Should spell out tag values", () => {
    expect(
      createTagValueAbbreviationPolicy().remediateResource({
        props: { tags: { Environment: "prod", Name: "frontier" } },
        type: "aws:s3/bucket:Bucket",
      }),
    ).toStrictEqual({ tags: { Environment: "production", Name: "frontier" } });
  });

  test("Should spell out values in labels, Kubernetes labels and provider default tags", () => {
    expect(
      createTagValueAbbreviationPolicy().remediateResource({
        props: { labels: { environment: "prod" } },
        type: "gcp:storage/bucket:Bucket",
      }),
    ).toStrictEqual({ labels: { environment: "production" } });

    expect(
      createTagValueAbbreviationPolicy().remediateResource({
        props: { metadata: { labels: { environment: "dev" }, name: "frontier" } },
        type: "kubernetes:core/v1:Namespace",
      }),
    ).toStrictEqual({ metadata: { labels: { environment: "development" }, name: "frontier" } });

    expect(
      createTagValueAbbreviationPolicy().remediateResource({
        props: { defaultTags: JSON.stringify({ tags: { Environment: "prod" } }), region: "us-gov-west-1" },
        type: "pulumi:providers:aws",
      }),
    ).toStrictEqual({
      defaultTags: JSON.stringify({ tags: { Environment: "production" } }),
      region: "us-gov-west-1",
    });
  });

  test("Should leave values whose abbreviations have more than one replacement", () => {
    expect(
      createTagValueAbbreviationPolicy().remediateResource({
        props: { tags: { Folder: "dir" } },
        type: "aws:s3/bucket:Bucket",
      }),
    ).toBeUndefined();
  });

  test("Should skip ignored types", () => {
    const reportViolation = vi.fn();

    createTagValueAbbreviationPolicy({ ignoreTypeList: ["aws:s3/bucket:Bucket"] }).validateResource(
      { props: { tags: { Environment: "prod" } }, type: "aws:s3/bucket:Bucket" },
      reportViolation,
    );

    expect(reportViolation).not.toHaveBeenCalled();
  });
});
