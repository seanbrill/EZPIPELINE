import * as fs from "fs";
import path from "path";
import Logger from "./Logger.js";
import { parse } from 'yaml';
import { validateSteps } from '../services/substeps.js';
import { VersioningService } from "../services/VersioningService.js";
import { v4 as uuidv4 } from 'uuid';

import { PIPELINES_DIR } from "../config/index.js";
import { deleteEnv } from "../services/EnvLayers.js";

export class ConfigController {
    private static instance: ConfigController;
    private logger = Logger.getInstance();
    private rootDir = PIPELINES_DIR;

    private constructor() {
        if (!fs.existsSync(this.rootDir)) {
            fs.mkdirSync(this.rootDir, { recursive: true });
        }
    }

    public static getInstance(): ConfigController {
        if (!ConfigController.instance) {
            ConfigController.instance = new ConfigController();
        }
        return ConfigController.instance;
    }

    public getFiles() {
        // Recursive function to build file tree
        const getFileTree = (dir: string, baseDir: string): any[] => {
            if (!fs.existsSync(dir)) return [];
            const items = fs.readdirSync(dir, { withFileTypes: true });

            return items
                // `resources` is a group's file store, not a group. It is
                // managed from Settings -> Resources and from the dashboard's
                // Group Config, and showing it here presented config storage
                // as a browsable folder with a delete button on it.
                .filter(item => item.name !== 'yaml' && item.name !== 'env' && item.name !== 'resources')
                .map(item => {
                    const fullPath = path.join(dir, item.name);
                    const relativePath = path.relative(baseDir, fullPath);

                    if (item.isDirectory()) {
                        // Check if this directory is a Pipeline Bundle
                        const hasPipelineMarker = fs.existsSync(path.join(fullPath, '.pipeline'));
                        const hasConfigYaml = fs.existsSync(path.join(fullPath, 'config.ezpipeline.yaml'));
                        const hasPipelineYaml = fs.existsSync(path.join(fullPath, 'pipeline.yaml'));

                        if (hasPipelineMarker || hasConfigYaml || hasPipelineYaml) {
                            let displayName = item.name;
                            let environment: string | undefined;
                            let pipelineId: string | undefined;
                            // Two known names first, then ANY yaml in a
                            // .pipeline-marked directory.
                            //
                            // A bundle qualifies on the .pipeline marker alone,
                            // but the id was only ever parsed out of these two
                            // filenames, so a bundle whose file is named
                            // anything else (the shipped Demo uses
                            // demo-pipeline.yaml) got id: undefined. The
                            // permission filter in routes/index.ts then drops
                            // every node without an id, so it was created,
                            // listed by /api/targets, and invisible in the file
                            // tree.
                            let configFile: string | null = hasPipelineYaml
                                ? 'pipeline.yaml'
                                : (hasConfigYaml ? 'config.ezpipeline.yaml' : null);
                            if (!configFile && hasPipelineMarker) {
                                configFile =
                                    fs.readdirSync(fullPath)
                                        .find((f) => /\.ya?ml$/i.test(f) && !f.startsWith('.')) ?? null;
                            }

                            if (configFile) {
                                try {
                                    const configContent = fs.readFileSync(path.join(fullPath, configFile), 'utf-8');
                                    const config = parse(configContent);
                                    if (config) {
                                        if (config.appName) displayName = config.appName;
                                        if (config.environment) environment = config.environment;
                                        if (config.id) pipelineId = config.id;
                                    }
                                } catch (e: any) {
                                    this.logger.error(`Failed to parse config for ${fullPath}: ${e.message}`);
                                    // Fallback to directory name if parsing fails
                                }
                            }

                            return {
                                id: pipelineId,
                                name: displayName,
                                originalName: item.name, // Keep original folder name for reference if needed
                                type: "pipeline",
                                path: relativePath,
                                filePath: path.join(relativePath, configFile || ''),
                                environment // Pass environment to frontend
                                // Treated as a leaf node
                            };
                        }

                        return {
                            name: item.name,
                            type: "directory",
                            path: relativePath,
                            children: getFileTree(fullPath, baseDir)
                        };
                    } else {
                        return {
                            name: item.name,
                            type: "file",
                            path: relativePath
                        };
                    }
                });
        };

        return {
            yaml: getFileTree(this.rootDir, this.rootDir),
            env: [] // Deprecated but kept for type compatibility if needed
        };
    }

    public getFileContent(type: "yaml" | "env", filePath: string): string {
        // Ignore type, use rootDir
        const fullPath = path.resolve(this.rootDir, filePath);
        // `startsWith(rootDir)` alone is true for a SIBLING directory: a root
        // of /data/pipelines also admitted /data/pipelines-secrets. Comparing
        // against rootDir + separator is what actually confines it.
        const root = path.resolve(this.rootDir);
        if (fullPath !== root && !fullPath.startsWith(root + path.sep)) {
            throw new Error("Invalid file path");
        }

        if (!fs.existsSync(fullPath)) {
            throw new Error("File not found");
        }

        return fs.readFileSync(fullPath, "utf-8");
    }

    public saveFileContent(type: "yaml" | "env", filePath: string, content: string) {
        const fullPath = path.resolve(this.rootDir, filePath);

        // `startsWith(rootDir)` alone is true for a SIBLING directory: a root
        // of /data/pipelines also admitted /data/pipelines-secrets. Comparing
        // against rootDir + separator is what actually confines it.
        const root = path.resolve(this.rootDir);
        if (fullPath !== root && !fullPath.startsWith(root + path.sep)) {
            throw new Error("Invalid file path");
        }

        // Create directory if it doesn't exist (handle uploads to new folders)
        const dir = path.dirname(fullPath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }

        // Versioning: Backup existing file before overwrite
        // A pipeline whose steps are the wrong shape is refused before it
        // replaces one that runs. Unparseable YAML is left to the loader, as before.
        if (type === "yaml" && /\.ya?ml$/i.test(fullPath)) {
            let doc: any = null;
            try { doc = parse(content.split('\n---')[0]); } catch { doc = null; }
            if (doc && typeof doc === "object" && "steps" in doc) {
                const problems = validateSteps(doc.steps);
                if (problems.length) throw Object.assign(new Error(`The steps are not valid: ${problems.join("; ")}`), { status: 400, problems });
            }
        }

        if (fs.existsSync(fullPath)) {
            this.createBackup(fullPath);
        }

        fs.writeFileSync(fullPath, content, "utf-8");
        this.logger.info(`💾 Configuration saved: ${fullPath}`);
    }

    private createBackup(filePath: string) {
        try {
            const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
            // Store versions in the same directory as the file, under a 'versions' folder
            const versionDir = path.join(path.dirname(filePath), "versions");
            const fileName = path.basename(filePath);
            const backupName = `${fileName}.${timestamp}.bak`;

            if (!fs.existsSync(versionDir)) {
                fs.mkdirSync(versionDir, { recursive: true });
            }

            fs.copyFileSync(filePath, path.join(versionDir, backupName));
            this.logger.info(`📦 Config backup created: ${path.join(versionDir, backupName)}`);
        } catch (error) {
            this.logger.error("Failed to create config backup", error);
        }
    }

    public createFolder(type: "yaml" | "env", folderPath: string) {
        const fullPath = path.resolve(this.rootDir, folderPath);

        // Separator-aware, like getFileContent and saveFileContent.
        //
        // `startsWith(rootDir)` alone is true for a SIBLING directory: a root
        // of /data/pipelines also admitted /data/pipelines-secrets. The other
        // three call sites were corrected earlier and this one was missed,
        // which matters more now that the name validation upstream allows a
        // dot and therefore no longer refuses "..' by character class alone.
        const root = path.resolve(this.rootDir);
        if (fullPath !== root && !fullPath.startsWith(root + path.sep)) {
            throw new Error("Invalid folder path");
        }

        if (fs.existsSync(fullPath)) {
            throw new Error("Folder already exists");
        }

        fs.mkdirSync(fullPath, { recursive: true });
        this.logger.info(`📂 Folder created: ${fullPath}`);
    }

    public moveFile(type: "yaml" | "env", currentPath: string, newPath: string) {
        const fullCurrentPath = path.resolve(this.rootDir, currentPath);
        const fullNewPath = path.resolve(this.rootDir, newPath);

        // Inside the root, never the root itself, and not a sibling that shares its prefix
        // (/data/pipelines-old passed a bare startsWith(/data/pipelines)).
        if (!this.isInside(fullCurrentPath) || !this.isInside(fullNewPath)) {
            throw new Error("Invalid path");
        }

        if (!fs.existsSync(fullCurrentPath)) {
            throw new Error(`Source file not found: ${fullCurrentPath}`);
        }

        const newDir = path.dirname(fullNewPath);
        if (!fs.existsSync(newDir)) {
            fs.mkdirSync(newDir, { recursive: true });
        }

        fs.renameSync(fullCurrentPath, fullNewPath);
        this.logger.info(`🚚 File moved: ${currentPath} -> ${newPath}`);
    }
    /** Strictly inside the pipelines folder: not the folder itself, not a sibling sharing its name's prefix. */
    private isInside(full: string): boolean {
        const root = path.resolve(this.rootDir);
        return full.startsWith(root + path.sep);
    }

    public deleteFolder(type: "yaml" | "env", folderPath: string) {
        const fullPath = path.resolve(this.rootDir, folderPath);

        if (!this.isInside(fullPath)) {
            throw new Error("Invalid folder path");
        }

        if (!fs.existsSync(fullPath)) {
            throw new Error("Folder not found");
        }

        // Safety: Don't delete root
        if (fullPath === this.rootDir) {
            throw new Error("Cannot delete root directory");
        }

        fs.rmSync(fullPath, { recursive: true, force: true });
        this.logger.info(`🗑️ Folder deleted: ${fullPath}`);
    }

    public deleteFile(type: "yaml" | "env", filePath: string) {
        const fullPath = path.resolve(this.rootDir, filePath);

        // `startsWith(rootDir)` alone is true for a SIBLING directory: a root
        // of /data/pipelines also admitted /data/pipelines-secrets. Comparing
        // against rootDir + separator is what actually confines it.
        const root = path.resolve(this.rootDir);
        if (fullPath !== root && !fullPath.startsWith(root + path.sep)) {
            throw new Error("Invalid file path");
        }

        if (!fs.existsSync(fullPath)) {
            throw new Error("File not found");
        }

        if (fs.lstatSync(fullPath).isDirectory()) {
            throw new Error("Path is a directory, use deleteFolder instead");
        }

        fs.unlinkSync(fullPath);
        this.logger.info(`🗑️ File deleted: ${fullPath}`);
    }

    public createPipelineBundle(group: string, name: string, author: string, yaml?: string, givenId?: string): void {
        const id = givenId ?? uuidv4();
        // Sanitize group path to prevent traversal, but allow multiple levels
        // Remove .. and leading/trailing slashes
        const safeGroup = group ? group.replace(/\.\./g, '').replace(/^\/+|\/+$/g, '') : '';

        // Bundle Directory: data/pipelines/<Group>/<Name>
        const bundleDir = path.join(this.rootDir, safeGroup, name);
        const root = path.resolve(this.rootDir);
        if (!path.resolve(bundleDir).startsWith(root + path.sep)) throw new Error("A pipeline goes inside the pipelines folder.");

        if (fs.existsSync(bundleDir)) {
            throw new Error(`Pipeline '${name}' already exists in group '${group}'`);
        }

        // Create Structure
        fs.mkdirSync(bundleDir, { recursive: true });
        fs.mkdirSync(path.join(bundleDir, 'resources'), { recursive: true });

        // Marker
        fs.writeFileSync(path.join(bundleDir, '.pipeline'), '', 'utf-8');

        // Config
        const yamlContent = yaml ?? `
id: ${id}
appName: ${JSON.stringify(name)}
version: 1.0.0
description: Created via UI

steps:
  - name: Start
    run: echo "Pipeline started"
`.trim();
        fs.writeFileSync(path.join(bundleDir, 'pipeline.yaml'), yamlContent, 'utf-8');

        // Env
        const envContent = `# Environment variables for ${name.replace(/[\r\n]/g, ' ')}\n`;
        fs.writeFileSync(path.join(bundleDir, '.env'), envContent, 'utf-8');

        this.logger.info(`✨ Created pipeline bundle: ${bundleDir}`);
    }

    /**
     * Copy a pipeline under a new name, as a bundle of its own. Returns the copy's id.
     *
     * `filePath` is the pipeline's own file, relative to the pipelines folder.
     * In a bundle (a folder with a `.pipeline` marker) the whole folder comes
     * along except what belongs to its runs (workspace, build-history), and
     * THAT file gets the new id and name, whatever it is called: matching only
     * "pipeline.yaml" left a bundle's demo-pipeline.yaml with its source's id,
     * so two pipelines answered to one id. A loose file (no marker: its folder
     * is a group holding other pipelines) is copied alone, into a new bundle,
     * never the folder around it. `edit` has the last word on the file (New
     * pipeline sets its environment with it).
     */
    public copyPipeline(filePath: string, targetGroup: string, newName: string, author: string, edit?: (content: string) => string): string {
        const sourceFile = path.resolve(this.rootDir, filePath);
        if (!this.isInside(sourceFile) || !fs.existsSync(sourceFile)) throw new Error(`Source pipeline not found: ${filePath}`);
        const newId = uuidv4();
        const rewrite = (content: string) => {
            content = /^id:\s*.*$/m.test(content) ? content.replace(/^id:\s*.*$/m, `id: ${newId}`) : `id: ${newId}\n${content}`;
            content = /^appName:\s*.*$/m.test(content) ? content.replace(/^appName:\s*.*$/m, `appName: ${JSON.stringify(newName)}`) : `appName: ${JSON.stringify(newName)}\n${content}`;
            return edit ? edit(content) : content;
        };

        const sourceDir = path.dirname(sourceFile);
        if (!fs.existsSync(path.join(sourceDir, '.pipeline'))) {
            this.createPipelineBundle(targetGroup, newName, author, rewrite(fs.readFileSync(sourceFile, 'utf-8')), newId);
            this.logger.info(`📋 Copied pipeline file: ${filePath} -> ${targetGroup}/${newName}`);
            return newId;
        }

        const safeGroup = targetGroup ? targetGroup.replace(/\.\./g, '').replace(/^\/+|\/+$/g, '') : '';
        const targetDir = path.join(this.rootDir, safeGroup, newName);
        if (!path.resolve(targetDir).startsWith(path.resolve(this.rootDir) + path.sep)) throw new Error("A pipeline goes inside the pipelines folder.");
        if (fs.existsSync(targetDir)) throw new Error(`Pipeline '${newName}' already exists in group '${targetGroup}'`);

        /** What a run leaves behind in its bundle: not part of the pipeline. */
        const RUN_STATE = new Set(['workspace', 'build-history']);
        const copyRecursive = (src: string, dest: string) => {
            if (fs.lstatSync(src).isDirectory()) {
                fs.mkdirSync(dest, { recursive: true });
                for (const child of fs.readdirSync(src)) {
                    if (src === sourceDir && RUN_STATE.has(child)) continue;
                    copyRecursive(path.join(src, child), path.join(dest, child));
                }
            } else if (src === sourceFile) {
                fs.writeFileSync(dest, rewrite(fs.readFileSync(src, 'utf-8')), 'utf-8');
            } else {
                fs.copyFileSync(src, dest);
            }
        };

        try {
            copyRecursive(sourceDir, targetDir);
            this.logger.info(`📋 Copied pipeline: ${filePath} -> ${targetDir}`);
            return newId;
        } catch (e: any) {
            this.logger.error(`Failed to copy pipeline`, e);
            // Half a copy would be a broken pipeline in the list.
            try { fs.rmSync(targetDir, { recursive: true, force: true }); } catch { /* best effort */ }
            throw new Error(`Copy failed: ${e.message}`);
        }
    }

    public listFiles(type: "yaml" | "env", subDir: string) {
        const fullPath = path.resolve(this.rootDir, subDir);

        if (fullPath !== path.resolve(this.rootDir) && !this.isInside(fullPath)) {
            throw new Error("Invalid path");
        }

        if (!fs.existsSync(fullPath)) {
            return [];
        }

        const items = fs.readdirSync(fullPath, { withFileTypes: true });
        return items.map(item => ({
            name: item.name,
            type: item.isDirectory() ? "directory" : "file",
            path: path.relative(this.rootDir, path.join(fullPath, item.name)),
            size: item.isFile() ? fs.statSync(path.join(fullPath, item.name)).size : 0,
            updatedAt: fs.statSync(path.join(fullPath, item.name)).mtime
        }));
    }
    public getEnvKeys(filePath: string): string[] {
        const fullPath = path.resolve(this.rootDir, filePath);
        // `startsWith(rootDir)` alone is true for a SIBLING directory: a root
        // of /data/pipelines also admitted /data/pipelines-secrets. Comparing
        // against rootDir + separator is what actually confines it.
        const root = path.resolve(this.rootDir);
        if (fullPath !== root && !fullPath.startsWith(root + path.sep)) {
            throw new Error("Invalid file path");
        }

        if (!fs.existsSync(fullPath)) {
            throw new Error("File not found");
        }

        const content = fs.readFileSync(fullPath, "utf-8");
        const keys: string[] = [];

        content.split('\n').forEach(line => {
            const trimmed = line.trim();
            // Match KEY=... or export KEY=...
            if (!trimmed || trimmed.startsWith('#')) return;

            const match = trimmed.match(/^(?:export\s+)?([a-zA-Z_][a-zA-Z0-9_]*)=/);
            if (match) {
                keys.push(match[1]);
            }
        });

        return keys;
    }

    // Global Environment Variables Management
    private getGlobalEnvPath(): string {
        return path.join(path.dirname(this.rootDir), '.env.global');
    }

    public getGlobalEnvKeys(): string[] {
        const globalEnvPath = this.getGlobalEnvPath();

        if (!fs.existsSync(globalEnvPath)) {
            return [];
        }

        const content = fs.readFileSync(globalEnvPath, "utf-8");
        const keys: string[] = [];

        content.split('\n').forEach(line => {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#')) return;

            const match = trimmed.match(/^(?:export\s+)?([a-zA-Z_][a-zA-Z0-9_]*)=/);
            if (match) {
                keys.push(match[1]);
            }
        });

        return keys;
    }

    public getGlobalEnvKeysWithValues(): Array<{ key: string; value: string }> {
        const globalEnvPath = this.getGlobalEnvPath();

        if (!fs.existsSync(globalEnvPath)) {
            return [];
        }

        const content = fs.readFileSync(globalEnvPath, "utf-8");
        const vars: Array<{ key: string; value: string }> = [];

        content.split('\n').forEach(line => {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#')) return;

            const match = trimmed.match(/^(?:export\s+)?([a-zA-Z_][a-zA-Z0-9_]*)=(.*)$/);
            if (match) {
                vars.push({ key: match[1], value: match[2] });
            }
        });

        return vars;
    }

    public setGlobalEnvVariable(key: string, value: string): void {
        const globalEnvPath = this.getGlobalEnvPath();
        let content = '';

        if (fs.existsSync(globalEnvPath)) {
            content = fs.readFileSync(globalEnvPath, "utf-8");
        }

        const lines = content.split('\n');
        let found = false;

        const newLines = lines.map(line => {
            const trimmed = line.trim();
            if (trimmed.startsWith(`${key}=`) || trimmed.startsWith(`export ${key}=`)) {
                found = true;
                return `${key}=${value}`;
            }
            return line;
        });

        if (!found) {
            newLines.push(`${key}=${value}`);
        }

        fs.writeFileSync(globalEnvPath, newLines.join('\n'), "utf-8");
        process.env[key] = value;
        this.logger.info(`🌍 Global env variable set: ${key}`);
    }

    public deleteGlobalEnvVariable(key: string): void {
        const globalEnvPath = this.getGlobalEnvPath();

        if (!fs.existsSync(globalEnvPath)) {
            return;
        }

        // Through EnvLayers, so the key's description and @secret mark go with it
        // instead of attaching themselves to the variable below.
        deleteEnv(globalEnvPath, key);
        delete process.env[key];
        this.logger.info(`🗑️ Global env variable deleted: ${key}`);
    }

    // ── Group scoped environment ────────────────────────────────────────────
    //
    // Between the instance-wide globals and a pipeline's own file. Every
    // notch.fm pipeline needs the same Azure subscription; every FileFreak
    // pipeline needs a different one. Instance-wide means the two projects
    // share credentials they have no business sharing, and per-pipeline means
    // copies that drift.
    //
    // Unlike the globals, these are NOT loaded into the server's process
    // environment. The runner reads the file per run and applies it to that
    // run only - which is the whole point of scoping it.

    /**
     * A group name that cannot leave the pipelines directory.
     *
     * The name comes from a URL, so it is checked rather than trusted: a `..`
     * here would read or write anywhere on disk. Nested groups are real -
     * FileFreak/Client, Notch.fm/Infra - so a separator is allowed and
     * traversal is not. Rejecting '/' outright, which this used to do, made
     * every nested group unmanageable from the UI, and nested is most of them.
     */
    private validateGroup(group: string): string {
        const segments = group ? group.split(/[\\/]/).filter(Boolean) : [];
        if (
            !group ||
            path.isAbsolute(group) ||
            segments.length === 0 ||
            segments.some(seg => seg === '..' || seg === '.')
        ) {
            throw new Error(`Invalid group name: ${group}`);
        }
        return segments.join(path.sep);
    }

    private getGroupEnvPath(group: string): string {
        return path.join(this.rootDir, this.validateGroup(group), '.env.group');
    }

    private parseEnvFile(filePath: string): Record<string, string> {
        if (!fs.existsSync(filePath)) return {};
        const out: Record<string, string> = {};
        for (const raw of fs.readFileSync(filePath, 'utf-8').split('\n')) {
            const line = raw.trim();
            if (!line || line.startsWith('#')) continue;
            const body = line.startsWith('export ') ? line.slice(7).trim() : line;
            const eq = body.indexOf('=');
            if (eq < 1) continue;
            const key = body.slice(0, eq).trim();
            if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
            let value = body.slice(eq + 1).trim();
            if (value.length >= 2 && ((value[0] === '"' && value.endsWith('"')) || (value[0] === "'" && value.endsWith("'")))) {
                value = value.slice(1, -1);
            }
            out[key] = value;
        }
        return out;
    }

    public getGroupEnvKeys(group: string): string[] {
        return Object.keys(this.parseEnvFile(this.getGroupEnvPath(group)));
    }

    public getGroupEnvWithValues(group: string): { key: string; value: string }[] {
        const vars = this.parseEnvFile(this.getGroupEnvPath(group));
        return Object.entries(vars).map(([key, value]) => ({ key, value }));
    }

    public setGroupEnvVariable(group: string, key: string, value: string): void {
        const filePath = this.getGroupEnvPath(group);
        fs.mkdirSync(path.dirname(filePath), { recursive: true });

        const existing = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf-8') : '';
        const lines = existing.split('\n');
        let found = false;
        const next = lines.map(line => {
            const t = line.trim();
            if (t.startsWith(`${key}=`) || t.startsWith(`export ${key}=`)) {
                found = true;
                return `${key}=${value}`;
            }
            return line;
        });
        if (!found) next.push(`${key}=${value}`);

        fs.writeFileSync(filePath, next.join('\n'), 'utf-8');
        // Deliberately NOT written into process.env. A group variable belongs
        // to that group's runs, and putting it in the server's environment is
        // exactly the leak this scoping exists to prevent.
        this.logger.info(`📁 Group env variable set: ${group}/${key}`);
    }

    public deleteGroupEnvVariable(group: string, key: string): void {
        const filePath = this.getGroupEnvPath(group);
        if (!fs.existsSync(filePath)) return;
        deleteEnv(filePath, key);
        this.logger.info(`🗑️ Group env variable deleted: ${group}/${key}`);
    }

    public loadGlobalEnv(): void {
        const globalEnvPath = this.getGlobalEnvPath();
        if (!fs.existsSync(globalEnvPath)) return;

        const content = fs.readFileSync(globalEnvPath, "utf-8");
        const lines = content.split('\n');

        lines.forEach(line => {
            const trimmed = line.trim();
            if (trimmed && !trimmed.startsWith('#')) {
                const parts = trimmed.split('=');
                if (parts.length >= 2) {
                    let key = parts[0].trim();
                    if (key.startsWith('export ')) {
                        key = key.substring(7).trim();
                    }
                    // Handle quoted values? minimal support for now.
                    // Join back incase value had =
                    const value = parts.slice(1).join('=').trim();
                    process.env[key] = value;
                }
            }
        });
        this.logger.info(`🌍 Loaded global environment variables from ${globalEnvPath}`);
    }

    public getGlobalEnvContent(): string {
        const globalEnvPath = this.getGlobalEnvPath();

        if (!fs.existsSync(globalEnvPath)) {
            return '';
        }

        return fs.readFileSync(globalEnvPath, "utf-8");
    }

    // Global Resources Management
    private getGlobalResourcesDir(): string {
        const dir = path.join(path.dirname(this.rootDir), 'global/resources');
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        return dir;
    }

    public getGlobalResources(): any[] {
        const dir = this.getGlobalResourcesDir();
        const items = fs.readdirSync(dir, { withFileTypes: true });
        return items
            .filter(item => item.isFile())
            .map(item => ({
                name: item.name,
                path: `global/resources/${item.name}`,
                size: fs.statSync(path.join(dir, item.name)).size,
                updatedAt: fs.statSync(path.join(dir, item.name)).mtime
            }));
    }

    public deleteGlobalResource(fileName: string): void {
        const dir = this.getGlobalResourcesDir();
        const fullPath = path.join(dir, this.safeFileName(fileName));
        if (fs.existsSync(fullPath)) {
            fs.unlinkSync(fullPath);
            this.logger.info(`🗑️ Global resource deleted: ${fileName}`);
        } else {
            throw new Error("Resource not found");
        }
    }

    public saveGlobalResource(tempPath: string, originalName: string): string {
        const dir = this.getGlobalResourcesDir();
        const targetPath = path.join(dir, this.safeFileName(originalName));

        // Rename (move)
        fs.renameSync(tempPath, targetPath);
        this.logger.info(`💾 Global resource saved: ${targetPath}`);
        return targetPath;
    }

    /**
     * A file name, and nothing that can leave the directory it is joined to.
     *
     * Upload names come from the client, so `../../.ssh/authorized_keys` is a
     * name a browser will happily send. path.basename strips every separator
     * and the leading-dot check stops `..` itself.
     */
    private safeFileName(name: string): string {
        const base = path.basename(name || '');
        if (!base || base === '.' || base === '..') {
            throw new Error(`Invalid file name: ${name}`);
        }
        return base;
    }

    // ── Group-scoped resources ──────────────────────────────────────────────
    //
    // The same three operations as the global ones above, one level in. A
    // deploy key that every notch.fm pipeline needs belongs here rather than
    // copied into each pipeline, where the copies drift, or instance-wide,
    // where FileFreak's pipelines can read it.
    //
    // Lives at <pipelines>/<group>/resources, beside the group's .env.group.
    // Pipeline discovery looks for pipeline.yaml, config.ezpipeline.yaml or a
    // .pipeline marker, and a bare resources directory has none of them, so
    // this cannot be mistaken for a pipeline.

    private getGroupResourcesDir(group: string): string {
        const dir = path.join(this.rootDir, this.validateGroup(group), 'resources');
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        return dir;
    }

    public getGroupResources(group: string): any[] {
        const dir = this.getGroupResourcesDir(group);
        return fs.readdirSync(dir, { withFileTypes: true })
            .filter(item => item.isFile())
            .map(item => {
                const stat = fs.statSync(path.join(dir, item.name));
                return {
                    name: item.name,
                    path: `${group}/resources/${item.name}`,
                    size: stat.size,
                    updatedAt: stat.mtime
                };
            });
    }

    public saveGroupResource(group: string, tempPath: string, originalName: string): string {
        const dir = this.getGroupResourcesDir(group);
        const targetPath = path.join(dir, this.safeFileName(originalName));
        fs.renameSync(tempPath, targetPath);
        this.logger.info(`💾 Group resource saved: ${targetPath}`);
        return targetPath;
    }

    public deleteGroupResource(group: string, fileName: string): void {
        const dir = this.getGroupResourcesDir(group);
        const fullPath = path.join(dir, this.safeFileName(fileName));
        if (!fs.existsSync(fullPath)) {
            throw new Error("Resource not found");
        }
        fs.unlinkSync(fullPath);
        this.logger.info(`🗑️ Group resource deleted: ${group}/${fileName}`);
    }
}
