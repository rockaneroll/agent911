import { spawnSync } from "node:child_process";

export function check(run: (stage: string) => boolean) {
	for (const stage of ["typecheck", "lint", "build", "test", "hygiene:check"]) {
		if (!run(stage))
			return `Verification failed at ${stage}. Run npm run ${stage} for details.`;
	}
}

if (import.meta.main) {
	const error = check((stage) => {
		const npm = process.env.npm_execpath;
		if (!npm) throw Error("Use npm run check");
		const result = spawnSync(process.execPath, [npm, "run", stage], {
			timeout: 120000,
		});
		return result.status === 0 && !result.error;
	});
	if (error) {
		console.error(error);
		process.exitCode = 1;
	}
}
