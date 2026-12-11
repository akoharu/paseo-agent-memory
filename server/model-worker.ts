/**
 * The download process for the search models. The plugin writes this to its data folder and runs
 * it with Node (detached), so it keeps going when the screen closes or the plugin reloads.
 *
 * Input: a job JSON file (argv[2]) with the models, the model folder, the Hugging Face endpoint,
 * the status file path, and the QMD paths. For each model that is not on disk yet:
 *   1. HEAD <endpoint>/<repo>/resolve/main/<path> without following the redirect. Hugging Face
 *      sends the file's sha256 in X-Linked-ETag and its size in X-Linked-Size.
 *   2. GET the file into <target>.part, resuming a partial file with a Range request.
 *   3. Check the sha256. A wrong hash deletes the part file and fails the job.
 *   4. Rename the part file to the name node-llama-cpp looks for.
 * When all models are on disk, it links qmd -> qmd.off so om sees QMD again.
 * Progress goes to the status file at most once a second.
 *
 * Plain JavaScript with no dependencies and no template literals (this is a String.raw template).
 */
export const MODEL_WORKER_SCRIPT = String.raw`// Agent memory: search model download. Written by the Agent memory Paseo plugin.
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, lstatSync, openSync, readSync, closeSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync, mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";

const job = JSON.parse(readFileSync(process.argv[2], "utf8"));
const STALL_MS = Number(process.env.AM_STALL_MS || 60000);
const status = { pid: process.pid, state: "downloading", index: 0, phase: "download", doneBytes: 0, totalBytes: 0, startedAt: new Date().toISOString(), updatedAt: "", error: null, sizes: {} };
let lastWrite = 0;
function save(force) {
	const now = Date.now();
	if (!force && now - lastWrite < 1000) return;
	lastWrite = now;
	status.updatedAt = new Date().toISOString();
	writeFileSync(job.jobPath + ".tmp", JSON.stringify(status));
	renameSync(job.jobPath + ".tmp", job.jobPath);
}
function log(msg) { console.log(new Date().toISOString() + " " + msg); }
function isGguf(p) {
	try {
		const fd = openSync(p, "r");
		const b = Buffer.alloc(4);
		const n = readSync(fd, b, 0, 4, 0);
		closeSync(fd);
		return n === 4 && b.toString("latin1") === "GGUF";
	} catch { return false; }
}
function url(m) {
	return job.endpoint + "/" + m.repo + "/resolve/main/" + m.path.split("/").map(encodeURIComponent).join("/");
}

async function meta(m) {
	const res = await fetch(url(m), { method: "HEAD", redirect: "manual" });
	if (res.status >= 400) throw new Error("Hugging Face answered " + res.status + " for " + m.repo + "/" + m.path);
	const sha = (res.headers.get("x-linked-etag") || "").replace(/^W\//, "").replace(/"/g, "").toLowerCase();
	const size = Number(res.headers.get("x-linked-size") || res.headers.get("content-length") || 0);
	if (!/^[0-9a-f]{64}$/.test(sha)) throw new Error("Hugging Face sent no sha256 for " + m.file + ", so the file cannot be checked");
	return { sha, size };
}

async function download(m, size) {
	const part = m.target + ".part";
	let start = existsSync(part) ? statSync(part).size : 0;
	if (size && start > size) { unlinkSync(part); start = 0; }
	const ctrl = new AbortController();
	let timer = setTimeout(() => ctrl.abort(), STALL_MS);
	const headers = start > 0 ? { Range: "bytes=" + start + "-" } : {};
	const res = await fetch(url(m), { headers, signal: ctrl.signal });
	if (!res.ok || !res.body) throw new Error("Download of " + m.file + " failed: HTTP " + res.status);
	if (start > 0 && res.status !== 206) start = 0; // the server ignored the range: start again
	const out = createWriteStream(part, { flags: start > 0 ? "a" : "w" });
	status.doneBytes = start;
	status.totalBytes = size;
	save(true);
	try {
		for await (const chunk of res.body) {
			clearTimeout(timer);
			timer = setTimeout(() => ctrl.abort(), STALL_MS);
			if (!out.write(chunk)) await new Promise((r) => out.once("drain", r));
			status.doneBytes += chunk.length;
			save(false);
		}
	} catch (e) {
		throw new Error(ctrl.signal.aborted ? "No data for " + Math.round(STALL_MS / 1000) + " s while downloading " + m.file : "Download of " + m.file + " stopped: " + (e && e.message ? e.message : e));
	} finally {
		clearTimeout(timer);
		await new Promise((r) => out.end(r));
	}
	return part;
}

function sha256(p) {
	return new Promise((resolve, reject) => {
		const h = createHash("sha256");
		createReadStream(p).on("data", (d) => { h.update(d); status.doneBytes += d.length; save(false); }).on("error", reject).on("end", () => resolve(h.digest("hex")));
	});
}

async function main() {
	mkdirSync(job.cacheDir, { recursive: true });
	// Learn every size first, so the progress total is right from the start.
	const metas = [];
	for (const m of job.models) {
		if (isGguf(m.target)) { status.sizes[m.file] = statSync(m.target).size; metas.push(null); continue; }
		const info = await meta(m);
		status.sizes[m.file] = info.size;
		metas.push(info);
	}
	save(true);
	for (let i = 0; i < job.models.length; i++) {
		const m = job.models[i];
		status.index = i;
		status.phase = "download";
		if (!metas[i]) {
			log("on disk: " + m.file);
			continue;
		}
		const { sha, size } = metas[i];
		log("downloading " + m.file + " (" + size + " bytes)");
		const part = await download(m, size);
		status.phase = "verify";
		status.doneBytes = 0;
		save(true);
		const got = await sha256(part);
		if (got !== sha) {
			unlinkSync(part);
			throw new Error("sha256 of " + m.file + " does not match Hugging Face (got " + got.slice(0, 12) + ", expected " + sha.slice(0, 12) + "). The file was deleted; try again");
		}
		if (!isGguf(part)) { unlinkSync(part); throw new Error(m.file + " is not a GGUF file"); }
		renameSync(part, m.target);
		log("verified " + m.file + " sha256 " + sha);
	}
	// Turn QMD on again: qmd -> qmd.off.
	let linked = false;
	try { lstatSync(job.qmd.pkg); } catch { if (existsSync(job.qmd.off)) { symlinkSync("qmd.off", job.qmd.pkg, "dir"); linked = true; } }
	log(linked ? "search on: linked qmd -> qmd.off" : "search models ready");
	status.state = "done";
	status.phase = "download";
	save(true);
}

main().catch((e) => {
	status.state = "failed";
	status.error = String(e && e.message ? e.message : e);
	log("FAILED: " + status.error);
	try { save(true); } catch {}
	process.exit(1);
});
`;
