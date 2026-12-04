import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import Logger from '../controllers/Logger.js';

import { DATA_DIR } from '../config/index.js';
import { inheritedEnv } from './serverEnv.js';

export interface Plugin {
    id: string;
    name: string;
    description: string;
    isInstalled: boolean;
    version?: string;
    installCommand?: string; // If auto-installable
    checkCommand?: string;
    /**
     * Baked into the server image, so there is nothing to install.
     *
     * Five of these had no installer at all and still rendered an Install
     * button: pressing it could only ever fail, because the plugin was already
     * there and nothing was wired to install it anyway. A control that cannot
     * do anything is worse than no control - it makes a person doubt the ones
     * that do work.
     *
     * The list still SHOWS them, because "is git available to my pipeline?" is
     * a real question with a useful answer. It just answers it instead of
     * offering to fix it.
     */
    builtin?: boolean;
    /** Where it sits on Settings › Plugins (design sheet f24). */
    category?: 'hosting' | 'cloud' | 'containers' | 'infrastructure' | 'data' | 'image';
    /** The word a step uses to call it, to say which pipelines would break without it. */
    command?: string;
    /** Installed into this server's plugin folder, so this server can remove it. */
    managed?: boolean;
    /** Plugins it runs on: installed first when they are not there (Bicep goes through az). */
    requires?: string[];
}

export class PluginManager {
    private static instance: PluginManager;
    private pluginsDir: string;
    private availablePlugins: Plugin[] = [
        // Cloud Provider CLIs
        {
            id: 'bicep',
            name: 'Bicep CLI',
            description: "Azure's infrastructure-as-code compiler. Needed by any pipeline that deploys a .bicep template.",
            isInstalled: false,
            // Through az, which owns the binary and puts it where az will look
            // for it. A standalone download lands somewhere az does not check,
            // so `az deployment` still reports bicep as missing. So it needs the
            // Azure CLI, which is installed first when it is not there.
            checkCommand: 'az bicep version',
            requires: ['azure-cli'],
        },
        {
            id: 'aws-cli',
            name: 'AWS CLI',
            description: 'Command line interface for Amazon Web Services',
            isInstalled: false,
            installCommand: 'curl "https://awscli.amazonaws.com/AWSCLIV2.pkg" -o "AWSCLIV2.pkg" && sudo installer -pkg AWSCLIV2.pkg -target /',
            checkCommand: 'aws --version'
        },
        {
            id: 'azure-cli',
            name: 'Azure CLI',
            description: 'Command line interface for Microsoft Azure',
            isInstalled: false,
            checkCommand: 'az --version'
        },
        {
            id: 'azcopy',
            name: 'AzCopy',
            description: 'Command-line utility for copying data to/from Azure Storage',
            isInstalled: false,
            checkCommand: 'azcopy --version'
        },
        {
            id: 'gcloud',
            name: 'Google Cloud CLI',
            description: 'gcloud and gsutil, for Cloud Run, GKE and Cloud Storage. Signs in with a service account key you add as a resource.',
            isInstalled: false,
            checkCommand: 'gcloud --version'
        },
        // Container & Orchestration
        {
            id: 'docker',
            // Installed by apps/server/Dockerfile, so this is a presence check.
            builtin: true,
            name: 'Docker',
            description: 'Platform for developing, shipping, and running applications in containers',
            isInstalled: false,
            checkCommand: 'docker --version'
        },
        {
            id: 'kubectl',
            name: 'kubectl',
            description: 'Kubernetes command-line tool for cluster management',
            isInstalled: false,
            checkCommand: 'kubectl version --client'
        },
        {
            id: 'helm',
            name: 'Helm',
            description: 'Kubernetes package manager for deploying applications',
            isInstalled: false,
            checkCommand: 'helm version'
        },
        // Infrastructure as Code
        {
            id: 'terraform',
            name: 'Terraform',
            description: 'Infrastructure as Code tool by HashiCorp',
            isInstalled: false,
            checkCommand: 'terraform version'
        },
        // Development Tools
        {
            id: 'git',
            // Installed by apps/server/Dockerfile, so this is a presence check.
            builtin: true,
            name: 'Git',
            description: 'Distributed version control system',
            isInstalled: false,
            checkCommand: 'git --version'
        },
        {
            id: 'node',
            // Installed by apps/server/Dockerfile, so this is a presence check.
            builtin: true,
            name: 'Node.js',
            description: 'JavaScript runtime environment',
            isInstalled: false,
            checkCommand: 'node --version'
        },
        {
            id: 'python3',
            // Installed by apps/server/Dockerfile, so this is a presence check.
            builtin: true,
            name: 'Python 3',
            description: 'Python programming language',
            isInstalled: false,
            checkCommand: 'python3 --version'
        },
        // Hosting
        {
            id: 'filefreak',
            name: 'FileFreak CLI',
            description: 'FileFreak from a terminal: copy files, deploy static sites and keep folders in step. Needed by any pipeline that calls filefreak or ff. Authenticates with FILEFREAK_KEY.',
            isInstalled: false,
            checkCommand: 'filefreak --version'
        },
        // Utilities
        {
            id: 'jq',
            name: 'jq',
            description: 'Command-line JSON processor',
            isInstalled: false,
            checkCommand: 'jq --version'
        },
        {
            id: 'yq',
            name: 'yq',
            description: 'Command-line YAML processor',
            isInstalled: false,
            checkCommand: 'yq --version'
        },
        {
            id: 'curl',
            // Installed by apps/server/Dockerfile, so this is a presence check.
            builtin: true,
            name: 'curl',
            description: 'Command-line HTTP client for data transfer',
            isInstalled: false,
            checkCommand: 'curl --version'
        },
        {
            id: 'openssl',
            // Installed by apps/server/Dockerfile, so this is a presence check.
            builtin: true,
            name: 'OpenSSL',
            description: 'Cryptography and SSL/TLS toolkit',
            isInstalled: false,
            checkCommand: 'openssl version'
        },
        {
            id: 'ssh',
            // Installed by apps/server/Dockerfile, so this is a presence check.
            builtin: true,
            name: 'SSH',
            description: 'Secure Shell client for remote access',
            isInstalled: false,
            checkCommand: 'ssh -V'
        }
    ];

    private constructor() {
        // A dedicated directory for the plugins that install locally; system
        // tools (docker, git, ssh) are only verified, never installed here.
        this.pluginsDir = path.resolve(DATA_DIR, 'plugins');
        if (!fs.existsSync(this.pluginsDir)) {
            fs.mkdirSync(this.pluginsDir, { recursive: true });
        }
    }

    private static readonly META: Record<string, Pick<Plugin, 'category' | 'command'>> = {
        filefreak: { category: 'hosting', command: 'filefreak|ff' },
        'aws-cli': { category: 'cloud', command: 'aws' },
        'azure-cli': { category: 'cloud', command: 'az' },
        gcloud: { category: 'cloud', command: 'gcloud|gsutil' },
        bicep: { category: 'cloud', command: 'bicep' },
        azcopy: { category: 'cloud', command: 'azcopy' },
        kubectl: { category: 'containers', command: 'kubectl' },
        helm: { category: 'containers', command: 'helm' },
        terraform: { category: 'infrastructure', command: 'terraform' },
        jq: { category: 'data', command: 'jq' },
        yq: { category: 'data', command: 'yq' },
    };

    /** Installs going now, so a second click does not start a second one, and a plugin that needs one waits for it. */
    private installing = new Map<string, Promise<void>>();

    public static getInstance(): PluginManager {
        if (!PluginManager.instance) {
            PluginManager.instance = new PluginManager();
        }
        return PluginManager.instance;
    }

    public async performHealthCheck() {
        const env = this.pluginEnv();

        for (const plugin of this.availablePlugins) {
            try {
                const checkCmd = plugin.checkCommand || `${plugin.id} --version`;
                const version = await this.checkVersion(checkCmd, env);
                plugin.isInstalled = true;
                // Check commands print anything from "jq-1.7.1" to a warning
                // line before the version. The first x.y(.z) is the version.
                plugin.version = version.match(/\d+\.\d+(?:\.\d+)?/)?.[0] ?? undefined;
            } catch (e) {
                plugin.isInstalled = false;
                plugin.version = undefined;
            }
            const meta = PluginManager.META[plugin.id];
            plugin.category = plugin.builtin ? 'image' : meta?.category ?? 'data';
            plugin.command = meta?.command;
            plugin.managed = !plugin.builtin && fs.existsSync(path.join(this.pluginsDir, plugin.id));
        }
    }

    /**
     * Take out a plugin this server installed. Only its own folder is touched:
     * a tool installed on the host some other way is not this server's to remove.
     */
    public removePlugin(id: string): void {
        const plugin = this.availablePlugins.find(p => p.id === id);
        if (!plugin || plugin.builtin) throw Object.assign(new Error("That is not a plugin this server can remove."), { status: 400 });
        if (this.installing.has(id)) throw Object.assign(new Error("It is being installed. Wait for that to finish."), { status: 409 });
        const dir = path.join(this.pluginsDir, id);
        if (!fs.existsSync(dir)) throw Object.assign(new Error("It was not installed by this server, so it stays. Remove it on the host."), { status: 400 });
        fs.rmSync(dir, { recursive: true, force: true });
        plugin.isInstalled = false;
        plugin.version = undefined;
        plugin.managed = false;
    }

    /**
     * The environment an installer or a check runs in: none of the server's secrets, and the
     * plugin folders first on PATH, as a step has them. Without them an installer that calls
     * another plugin (Bicep calls az) finds nothing.
     */
    private pluginEnv(): NodeJS.ProcessEnv {
        const env = inheritedEnv();
        return { ...env, PATH: [...this.getPluginBinPaths(), env.PATH || ''].join(path.delimiter) };
    }

    /** Is it there now, as a step would find it? Its version when it is. */
    private async check(plugin: Plugin): Promise<string | null> {
        try {
            const out = await this.checkVersion(plugin.checkCommand || `${plugin.id} --version`, this.pluginEnv());
            plugin.isInstalled = true;
            plugin.version = out.match(/\d+\.\d+(?:\.\d+)?/)?.[0] ?? undefined;
            return out;
        } catch {
            plugin.isInstalled = false;
            plugin.version = undefined;
            return null;
        }
    }

    private checkVersion(command: string, env: NodeJS.ProcessEnv): Promise<string> {
        return new Promise((resolve, reject) => {
            const child = spawn(command, { shell: true, env });
            let output = '';

            child.stdout.on('data', d => output += d.toString());
            child.stderr.on('data', d => output += d.toString());

            child.on('close', code => {
                if (code === 0) resolve(output.trim().split('\n')[0]);
                else reject(new Error(`Exit code ${code}`));
            });
            child.on('error', err => reject(err));
        });
    }

    public getPlugins(): Plugin[] {
        return this.availablePlugins;
    }

    public async refreshPlugins(): Promise<Plugin[]> {
        await this.performHealthCheck();
        return this.availablePlugins;
    }

    public getPluginBinPaths(): string[] {
        const paths: string[] = [];

        // 2. Installed plugins
        this.availablePlugins.forEach(p => {
            const pluginDir = path.join(this.pluginsDir, p.id);
            if (fs.existsSync(pluginDir)) {
                // AWS CLI (Linux) uses ./bin
                paths.push(path.join(pluginDir, 'bin'));
                // Python venv installs (Azure CLI; AWS CLI on a Mac): their command, not the venv.
                const venv = this.venvCommands(p, pluginDir);
                if (venv) paths.push(venv);
                // Root for some others?
                paths.push(pluginDir);
            }
        });

        return paths;
    }

    /**
     * A folder holding only a venv plugin's own command (az, aws), linked to the venv.
     *
     * The venv's bin folder itself also holds python3, python and pip, and first on PATH
     * they took the place of the system's for every step: a step's `pip install` went into
     * Azure CLI's venv, node-gyp built with its Python, and reinstalling Azure CLI ran
     * `python3 -m venv` with the python3 it was deleting. The link is relative, so it still
     * works after the data folder moves; the command finds its venv by its real path.
     */
    private venvCommands(p: Plugin, pluginDir: string): string | null {
        const venvBin = path.join(pluginDir, 'venv', 'bin');
        const command = (p.checkCommand ?? p.id).split(/\s+/)[0];
        if (!fs.existsSync(path.join(venvBin, command))) return null;
        const dir = path.join(pluginDir, 'commands');
        const link = path.join(dir, command);
        try {
            fs.mkdirSync(dir, { recursive: true });
            let there = false;
            try { fs.lstatSync(link); there = true; } catch { /* not made yet */ }
            if (!there) fs.symlinkSync(path.join('..', 'venv', 'bin', command), link);
            return dir;
        } catch (e) {
            // The whole venv on PATH, as before, rather than a plugin no step can find.
            Logger.getInstance().warn(`${p.name}: could not link ${command} (${e}); its whole venv is on PATH`);
            return venvBin;
        }
    }

    private detectOS(): 'darwin' | 'linux' | 'win32' | 'unknown' {
        const platform = process.platform;
        if (platform === 'darwin') return 'darwin';
        if (platform === 'linux') return 'linux';
        if (platform === 'win32') return 'win32';
        return 'unknown';
    }

    private detectArch(): 'x86_64' | 'aarch64' {
        const arch = process.arch;
        if (arch === 'arm64') return 'aarch64';
        return 'x86_64';
    }

    private getInstallCommand(id: string): string | null {
        const os = this.detectOS();
        const arch = this.detectArch();
        // Each project names its arm64 build differently.
        const arm = arch === 'aarch64';
        const goArch = arm ? 'arm64' : 'amd64';

        const commands: Record<string, Record<string, string>> = {
            'aws-cli': {
                'darwin': 'python3 -m venv venv && ./venv/bin/pip install awscli', // V1 via pip (No sudo)
                // Into this folder. The paths must be whole: given ./install, the installer
                // links bin/aws to "./install/…", which from bin/ is nowhere, so aws was
                // "installed" and never found.
                'linux': `curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-${arch}.zip" -o awscliv2.zip && unzip -qo awscliv2.zip && ./aws/install --update -i "$PWD/install" -b "$PWD/bin" && rm -rf aws awscliv2.zip`
            },
            'bicep': {
                // az owns the binary and knows where to put it. It also needs
                // libicu, which apps/server/Dockerfile installs - without it
                // this reports success and every later invocation dies in a
                // .NET stack trace about globalization.
                'darwin': 'az bicep install && az bicep version',
                'linux': 'az bicep install && az bicep version'
            },
            'azure-cli': {
                'darwin': 'python3 -m venv venv && ./venv/bin/pip install azure-cli',
                // ensurepip is not in Debian's base python3, so `python3 -m venv`
                // fails with "ensurepip is not available" and leaves a half made
                // venv behind. The server image is Debian bookworm, so the venv
                // package is installed first when it is missing.
                //
                // apt installs outside the data volume and is lost on a container
                // recreate; the VENV is inside it and survives, and a recreated
                // container has the same system python at the same path, so the
                // venv keeps working. Only a re-install would need apt again.
                'linux': 'if ! python3 -c "import ensurepip" 2>/dev/null; then apt-get update -qq && apt-get install -y -qq python3-venv; fi && rm -rf venv && python3 -m venv venv && ./venv/bin/pip install --quiet --upgrade pip && ./venv/bin/pip install azure-cli'
            },
            'azcopy': {
                'darwin': `curl -fsSL "https://aka.ms/downloadazcopy-v10-mac${arm ? '-arm64' : ''}" -o azcopy.zip && unzip -qo azcopy.zip && mkdir -p bin && cp azcopy_darwin_*/azcopy ./bin/ && chmod +x ./bin/azcopy`,
                'linux': `curl -fsSL "https://aka.ms/downloadazcopy-v10-linux${arm ? '-arm64' : ''}" -o azcopy.tar.gz && tar -xf azcopy.tar.gz && mkdir -p bin && cp azcopy_linux_*/azcopy ./bin/ && chmod +x ./bin/azcopy`
            },
            'docker': {
                'darwin': `curl -L "https://download.docker.com/mac/static/stable/${arch}/docker-20.10.9.tgz" -o docker.tgz && tar -xf docker.tgz && mkdir -p bin && cp docker/docker ./bin/ && chmod +x ./bin/docker`,
                'linux': `curl -L "https://download.docker.com/linux/static/stable/${arch}/docker-20.10.9.tgz" -o docker.tgz && tar -xf docker.tgz && mkdir -p bin && cp docker/docker ./bin/ && chmod +x ./bin/docker`
            },
            'kubectl': {
                'darwin': arch === 'aarch64'
                    ? 'curl -LO "https://dl.k8s.io/release/$(curl -L -s https://dl.k8s.io/release/stable.txt)/bin/darwin/arm64/kubectl" && chmod +x kubectl && mkdir -p bin && mv kubectl bin/'
                    : 'curl -LO "https://dl.k8s.io/release/$(curl -L -s https://dl.k8s.io/release/stable.txt)/bin/darwin/amd64/kubectl" && chmod +x kubectl && mkdir -p bin && mv kubectl bin/',
                'linux': `curl -fsSLO "https://dl.k8s.io/release/$(curl -fsSL https://dl.k8s.io/release/stable.txt)/bin/linux/${goArch}/kubectl" && chmod +x kubectl && mkdir -p bin && mv kubectl bin/`
            },
            'helm': {
                // Into ./bin, with no sudo: the script's default is /usr/local/bin,
                // which the server user cannot write and a container recreate loses.
                'darwin': 'mkdir -p bin && curl -fsSL https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-3 | HELM_INSTALL_DIR="$PWD/bin" USE_SUDO=false bash',
                'linux': 'mkdir -p bin && curl -fsSL https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-3 | HELM_INSTALL_DIR="$PWD/bin" USE_SUDO=false bash'
            },
            'terraform': {
                'darwin': arch === 'aarch64'
                    ? 'curl -LO https://releases.hashicorp.com/terraform/1.6.0/terraform_1.6.0_darwin_arm64.zip && unzip -o terraform_1.6.0_darwin_arm64.zip && mkdir -p bin && mv terraform bin/ && chmod +x bin/terraform'
                    : 'curl -LO https://releases.hashicorp.com/terraform/1.6.0/terraform_1.6.0_darwin_amd64.zip && unzip -o terraform_1.6.0_darwin_amd64.zip && mkdir -p bin && mv terraform bin/ && chmod +x bin/terraform',
                'linux': `curl -fsSLO https://releases.hashicorp.com/terraform/1.6.0/terraform_1.6.0_linux_${goArch}.zip && unzip -qo terraform_1.6.0_linux_${goArch}.zip && mkdir -p bin && mv terraform bin/ && chmod +x bin/terraform`
            },
            'jq': {
                'darwin': arch === 'aarch64'
                    ? 'curl -L https://github.com/jqlang/jq/releases/download/jq-1.7.1/jq-macos-arm64 -o jq && chmod +x jq && mkdir -p bin && mv jq bin/'
                    : 'curl -L https://github.com/jqlang/jq/releases/download/jq-1.7.1/jq-macos-amd64 -o jq && chmod +x jq && mkdir -p bin && mv jq bin/',
                'linux': `curl -fsSL https://github.com/jqlang/jq/releases/download/jq-1.7.1/jq-linux-${goArch} -o jq && chmod +x jq && mkdir -p bin && mv jq bin/`
            },
            'yq': {
                'darwin': arch === 'aarch64'
                    ? 'curl -L https://github.com/mikefarah/yq/releases/latest/download/yq_darwin_arm64 -o yq && chmod +x yq && mkdir -p bin && mv yq bin/'
                    : 'curl -L https://github.com/mikefarah/yq/releases/latest/download/yq_darwin_amd64 -o yq && chmod +x yq && mkdir -p bin && mv yq bin/',
                'linux': `curl -fsSL https://github.com/mikefarah/yq/releases/latest/download/yq_linux_${goArch} -o yq && chmod +x yq && mkdir -p bin && mv yq bin/`
            },
            'filefreak': {
                // FileFreak's own installer, pointed at this plugin's folder instead of
                // ~/.local/bin, which would be lost when the container is recreated. It
                // picks the build for this OS and CPU and refuses one whose size or hash
                // is not what FileFreak published. It leaves filefreak and ff in ./bin.
                'darwin': 'mkdir -p bin && export FILEFREAK_INSTALL="$PWD/bin" && curl -fsSL https://filefreak.io/install.sh | sh',
                'linux': 'mkdir -p bin && export FILEFREAK_INSTALL="$PWD/bin" && curl -fsSL https://filefreak.io/install.sh | sh'
            },
            'gcloud': {
                // Google's own archive, unpacked here, with no PATH or rc-file
                // changes; ./bin/gcloud is a link into it. Needs python3, which
                // the image has.
                'darwin': `curl -fsSL "https://dl.google.com/dl/cloudsdk/channels/rapid/downloads/google-cloud-cli-darwin-${arm ? 'arm' : 'x86_64'}.tar.gz" -o gcloud.tar.gz && rm -rf google-cloud-sdk && tar -xzf gcloud.tar.gz && ./google-cloud-sdk/install.sh --quiet --usage-reporting=false --path-update=false --command-completion=false && mkdir -p bin && ln -sf "$PWD/google-cloud-sdk/bin/gcloud" bin/gcloud && ln -sf "$PWD/google-cloud-sdk/bin/gsutil" bin/gsutil`,
                'linux': `curl -fsSL "https://dl.google.com/dl/cloudsdk/channels/rapid/downloads/google-cloud-cli-linux-${arm ? 'arm' : 'x86_64'}.tar.gz" -o gcloud.tar.gz && rm -rf google-cloud-sdk && tar -xzf gcloud.tar.gz && ./google-cloud-sdk/install.sh --quiet --usage-reporting=false --path-update=false --command-completion=false && mkdir -p bin && ln -sf "$PWD/google-cloud-sdk/bin/gcloud" bin/gcloud && ln -sf "$PWD/google-cloud-sdk/bin/gsutil" bin/gsutil`
            },
            'git': {
                'darwin': 'brew install git',
                'linux': 'sudo apt-get update && sudo apt-get install -y git'
            }
        };

        return commands[id]?.[os] || null;
    }

    public async installPlugin(id: string, onProgress: (log: string) => void): Promise<void> {
        const plugin = this.availablePlugins.find(p => p.id === id);
        if (!plugin) throw new Error("Plugin not found");
        if (this.installing.has(id)) throw Object.assign(new Error("It is already being installed."), { status: 409 });
        const command = this.getInstallCommand(id);
        if (!command) throw new Error(`Automated installation for ${plugin.name} is not supported on this OS (${this.detectOS()}).`);
        const run = this.install(plugin, command, onProgress);
        this.installing.set(id, run);
        try { await run; } finally { this.installing.delete(id); }
    }

    private async install(plugin: Plugin, command: string, onProgress: (log: string) => void): Promise<void> {
        // What it runs on first: waited for when it is being installed now, installed when it is not there.
        for (const need of plugin.requires ?? []) {
            const dep = this.availablePlugins.find(p => p.id === need);
            if (!dep) continue;
            const going = this.installing.get(need);
            if (going) {
                onProgress(`${plugin.name} needs ${dep.name}, which is being installed: waiting for it.\n`);
                await going.catch(() => { /* said below */ });
            }
            if (await this.check(dep)) continue;
            if (going) throw new Error(`${dep.name} did not install, and ${plugin.name} needs it. Its own log says why.`);
            onProgress(`${plugin.name} needs ${dep.name}: installing that first.\n\n`);
            await this.installPlugin(need, onProgress);
            onProgress(`\nNow ${plugin.name}.\n\n`);
        }

        const pluginDir = path.join(this.pluginsDir, plugin.id);
        const fresh = !fs.existsSync(pluginDir);
        if (fresh) fs.mkdirSync(pluginDir, { recursive: true });

        onProgress(`Detected OS: ${this.detectOS()}\n`);
        onProgress(`Installing in: ${pluginDir}\n`);
        onProgress(`Executing: ${command}\n`);
        if (command.includes('sudo')) {
            onProgress(`NOTE: This command requires sudo privileges. If the server user is not in sudoers with NOPASSWD, this will fail.\n`);
        }

        try {
            await new Promise<void>((resolve, reject) => {
                const child = spawn(command, {
                    shell: true,
                    cwd: pluginDir, // Execute in plugin directory
                    env: this.pluginEnv(), // an installer is someone else's code: none of the server's secrets
                });
                child.stdout.on('data', d => onProgress(d.toString()));
                child.stderr.on('data', d => onProgress(d.toString()));
                child.on('close', code => code === 0 ? resolve() : reject(new Error(`Installation failed with code ${code}`)));
                child.on('error', err => reject(err));
            });
            // Installed is when a step can call it: an installer that ends well and leaves
            // nothing on PATH (aws 2.1.0) is a failure, said as one.
            const check = plugin.checkCommand || `${plugin.id} --version`;
            const out = await this.check(plugin);
            if (out === null) throw new Error(`The installer finished, but "${check}" does not answer, so a step would not find ${plugin.command?.split('|')[0] ?? plugin.id} either.`);
            plugin.managed = true;
            onProgress(`\n${out}\nSuccessfully installed ${plugin.name}\n`);
        } catch (e) {
            // A failed first install leaves nothing behind, so the folder
            // does not make it look installed or removable.
            if (fresh) fs.rmSync(pluginDir, { recursive: true, force: true });
            throw e;
        }
    }

    private installNpmPackage(pkg: string, targetDir: string, onProgress: (log: string) => void): Promise<void> {
        return new Promise((resolve, reject) => {
            // Check for package.json in targetDir
            if (!fs.existsSync(path.join(targetDir, 'package.json'))) {
                // Should be created by ClaudeManager or we create simple one
                fs.writeFileSync(path.join(targetDir, 'package.json'), JSON.stringify({ name: 'ai-sandbox-env', version: '1.0.0', private: true }));
            }

            onProgress(`Installing ${pkg} in ${targetDir}...\n`);

            const child = spawn('npm', ['install', pkg], { cwd: targetDir, shell: true, env: inheritedEnv() });

            child.stdout.on('data', d => onProgress(d.toString()));
            child.stderr.on('data', d => onProgress(d.toString()));

            child.on('close', code => {
                if (code === 0) {
                    onProgress(`\nSuccessfully installed ${pkg}\n`);
                    resolve();
                } else {
                    reject(new Error(`npm install failed with code ${code}`));
                }
            });
        });
    }
}
