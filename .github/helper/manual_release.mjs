// Releases a manually bumped version as is.
//
// If healthcare/__init__.py is ahead of the latest release tag, tag and publish
// exactly that version and report manual=true so semantic-release is skipped.
// Otherwise report manual=false and leave versioning to semantic-release.

import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { generateNotes } from "@semantic-release/release-notes-generator";

const run = (cmd, args, input) =>
	execFileSync(cmd, args, { encoding: "utf8", input, maxBuffer: 64 * 1024 * 1024 }).trim();
const git = (...args) => run("git", args);

const setManual = (manual) => {
	if (process.env.GITHUB_OUTPUT) {
		appendFileSync(process.env.GITHUB_OUTPUT, `manual=${manual}\n`);
	}
	console.log(`manual=${manual}`);
};

const isNewer = (a, b) => a.localeCompare(b, undefined, { numeric: true }) > 0;

async function main() {
	const branch = process.env.GITHUB_REF_NAME || git("branch", "--show-current");
	const major = branch.match(/^version-(\d+)$/)?.[1];
	if (!major) return setManual(false);

	const version = readFileSync("healthcare/__init__.py", "utf8").match(
		/__version__\s*=\s*["'](\d+\.\d+\.\d+)["']/
	)?.[1];
	if (!version) throw new Error("No X.Y.Z __version__ in healthcare/__init__.py");
	if (version.split(".")[0] !== major) {
		throw new Error(`Version ${version} does not belong on ${branch}`);
	}

	const lastTag = git("tag", "--merged", "HEAD", "--list", `v${major}.*`, "--sort=-v:refname")
		.split("\n")
		.find((tag) => /^v\d+\.\d+\.\d+$/.test(tag));
	if (!lastTag || !isNewer(version, lastTag.slice(1))) return setManual(false);

	const tag = `v${version}`;
	if (git("tag", "--list", tag)) {
		throw new Error(`Tag ${tag} already exists on a commit that is not in ${branch}`);
	}

	const head = git("rev-parse", "HEAD");
	const commits = git("log", "--format=%H%x00%cI%x00%B%x00", `${lastTag}..HEAD`)
		.split("\0")
		.reduce((fields, field, i) => {
			if (i % 3 === 0) fields.push([]);
			fields.at(-1).push(field);
			return fields;
		}, [])
		.filter((fields) => fields.length === 3)
		.map(([hash, committerDate, message]) => ({
			hash: hash.trim(),
			committerDate,
			message: message.trim(),
		}));

	const repository = process.env.GITHUB_REPOSITORY;
	const notes = await generateNotes(
		{},
		{
			cwd: process.cwd(),
			commits,
			lastRelease: { version: lastTag.slice(1), gitTag: lastTag, gitHead: lastTag },
			nextRelease: { version, gitTag: tag, gitHead: head },
			options: { repositoryUrl: `https://github.com/${repository}` },
		}
	);

	if (process.env.DRY_RUN) {
		console.log(`Would release ${tag} at ${head}\n\n${notes}`);
	} else {
		run(
			"gh",
			["release", "create", tag, "--repo", repository, "--target", head, "--title", tag, "--notes-file", "-"],
			notes
		);
		console.log(`Released ${tag} at ${head}`);
	}

	setManual(true);
}

await main();
