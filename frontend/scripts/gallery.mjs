import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { parseSubmission, project } from "../playground/submission.ts";
import { decodeScene } from "../playground/share.ts";

// The browser decoder writes into a fixed RGBA buffer, even when running in CI.
if (!globalThis.ImageData) {
  globalThis.ImageData = class {
    constructor(width, height) {
      this.data = new Uint8ClampedArray(width * height * 4);
    }
  };
}

const [owner, name] = project.split("/");
const label = "gallery-approved";
export async function review(issue) {
  const approval = issue.timelineItems.nodes.filter((event) => event.label?.name === label).at(-1);
  if (approval?.actor?.login !== owner || !issue.author?.login) return;
  // Never include an edit made after approval. A same-second edit also needs a fresh review.
  if (issue.lastEditedAt && Date.parse(issue.lastEditedAt) >= Date.parse(approval.createdAt)) return;
  const scene = parseSubmission(issue.body);
  if (!scene) return;
  try {
    await decodeScene(scene.hash);
    return { ...scene, author: issue.author.login, issue: issue.number };
  } catch {
    return;
  }
}

const query = `query($owner:String!, $name:String!, $after:String, $label:String!) {
  repository(owner:$owner, name:$name) {
    issues(first:50, after:$after, labels:[$label], orderBy:{field:CREATED_AT, direction:DESC}) {
      pageInfo {hasNextPage endCursor}
      nodes {
        number author {login} body lastEditedAt
        timelineItems(last:20, itemTypes:[LABELED_EVENT]) {
          nodes { ...on LabeledEvent {actor {login} createdAt label {name}} }
        }
      }
    }
  }
}`;

async function publish() {
  if (process.env.GITHUB_REPOSITORY !== project) return;
  const entries = [];
  let after = null;
  do {
    const res = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: { Authorization: "Bearer " + process.env.GITHUB_TOKEN, "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables: { owner, name, label, after } }),
    });
    if (!res.ok) throw new Error("GitHub returned " + res.status);
    const { data, errors } = await res.json();
    if (errors) throw new Error(errors.map((e) => e.message).join(", "));
    const { nodes, pageInfo } = data.repository.issues;
    for (const issue of nodes) {
      const entry = await review(issue);
      if (entry) entries.push(entry);
      else console.warn("Skipped invalid or unreviewed issue #" + issue.number);
    }
    after = pageInfo.hasNextPage ? pageInfo.endCursor : null;
  } while (after);
  await writeFile(new URL("../dist-pages/community.json", import.meta.url), JSON.stringify(entries));
  console.log("Published " + entries.length + " community scenes");
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await publish();
