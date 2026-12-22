# Zsh shell configuration (fully declarative, replaces .zshrc)
{ config, pkgs, lib, isDarwin, ... }:

{
  programs.zsh = {
    enable = true;
    dotDir = config.home.homeDirectory;
    autosuggestion.enable = true;
    syntaxHighlighting.enable = true;
    enableCompletion = true;

    # History configuration
    history = {
      size = 10000;
      save = 20000;
      path = "${config.home.homeDirectory}/.zsh_history";
      ignoreDups = true;
      ignoreAllDups = true;
      ignoreSpace = true;
      extended = true;
      share = true;
    };

    # Shell aliases
    shellAliases = {
      # Nix: no reload-nix alias. Rebuilds go through `task rebuild`, which runs
      # activation as root and resolves darwinConfigurations.$(hostname -s)
      # itself.
      #
      # If you ever reinstate a direct alias, do NOT pin a hostname in the flake
      # ref: the old one hardcoded `#Thomas-MacBook-Pro` and would apply the
      # personal machine's config on the work one.

      # Kubernetes
      k = "kubectl";
      kbb = "kubectl run -i --tty --rm debug --image=busybox --restart=Never -- sh";

      # Editor
      v = "nvim";

      # Terminal tools
      z = "zellij";
      cat = "bat";
      tree = "tree --dirsfirst";
      # programs.eza (below) sets ls/la/lt/lla. Its `ll` is plain `eza -l`;
      # this keeps hidden files in it, like the old `ls -lah` habit. Don't add
      # -h: in eza that means --header, and sizes are human-readable anyway.
      ll = "eza -la";

      # Python
      py = "python3";
      python = "python3";
      venv = "source .venv/bin/activate";

      # Directories
      md = "mkdir";
      mdcd = "mkdir $_ && cd $_";

      # Git
      gs = "git status";

      # Docker
      dockert = "docker";  # Typo alias

      # Obsidian
      obsidian = "Obsidian";
      ob = "Obsidian";

      # Common typos
      clera = "clear";

      # File operations
      # `command ls`, not `ls`: ls is aliased to eza, where -t takes an argument.
      mvlatest = ''mv "$(command ls -t ~/Downloads/* | head -n1)" .'';
    };

    # Oh My Zsh configuration
    oh-my-zsh = {
      enable = true;
      plugins = [
        "1password"
        "aliases"
        "docker"
        "git"
        "git-auto-fetch"
        "gitignore"
        "gh"
        "golang"
        "helm"
        "kubectl"
        "node"
        "python"
        "web-search"
      ];
      # Disable theme since we use Starship
      theme = "";
    };

    # Session variables
    sessionVariables = {
      GOPATH = "${config.home.homeDirectory}/go";
      FZF_DEFAULT_COMMAND = "rg --files --hidden --follow --glob '!.git/'";
      FZF_CTRL_T_COMMAND = "rg --files --hidden --follow --glob '!.git/'";
      LS_COLORS = "no=0;97:fi=0;34:di=1;97:ln=1;97:pi=0;32:ex=1;35:ow=1;97";
    } // lib.optionalAttrs isDarwin {
      # macOS: Add libiconv to library path for Rust linking
      LIBRARY_PATH = "${pkgs.libiconv}/lib";
    };

    # Extra initialization (runs at the end of .zshrc)
    initContent = ''
      # Freeze terminal modes so a program that dies without restoring termios
      # (crashed TUI, dropped ssh, binary dumped to stdout) can't leave the tty
      # in raw mode. Without this, ISIG stays off and Ctrl+C silently stops
      # working for every later command in the tab. Use `ttyctl -u` to unfreeze
      # if you ever want an `stty` change to persist across prompts.
      ttyctl -f

      # Disable command correction (keep auto-suggestions but not corrections)
      unsetopt correct_all

      # Vi mode
      bindkey -v
      autoload -z edit-command-line
      zle -N edit-command-line
      bindkey -M vicmd v edit-command-line

      # Lazy load kubectl completion for faster shell startup
      if [[ $commands[kubectl] ]]; then
        kubectl() {
          if ! type __start_kubectl >/dev/null 2>&1; then
            source <(command kubectl completion zsh)
          fi
          command kubectl "$@"
        }
      fi

      # FZF key bindings if available
      [ -f ~/.fzf.zsh ] && source ~/.fzf.zsh

      # No nvm here on purpose. It is a third runtime manager alongside mise and
      # the profile, and it won: `node` resolved to ~/.nvm/versions/node/v24 instead
      # of the nodejs_22 declared in packages.nix. That is the same failure the
      # mise comment below warns about for asdf -- whichever hooks the shell last
      # silently wins. Pinned versions come from mise, everything else from the profile.

      # Zellij list sessions with columnar output (kubectl-style)
      zls() {
        if [[ "$1" == "--help" ]] || [[ "$1" == "-h" ]]; then
          echo "Usage: zls [OPTIONS]"
          echo ""
          echo "List Zellij sessions in columnar format (kubectl-style)"
          echo ""
          echo "Options:"
          echo "  -n, --no-formatting    Plain output without colors"
          echo "  -r, --reverse          List in reverse order"
          echo "  -s, --short            Show only session names"
          echo "  -h, --help             Show this help message"
          return 0
        fi

        # Grab the raw session list first, and stay silent when there are none
        # (Zellij otherwise writes "No active zellij sessions found." to stderr,
        # which is just noise on a fresh window).
        local sessions
        sessions="$(zellij list-sessions --no-formatting "$@" 2>/dev/null)"
        [[ -n "$sessions" ]] || return 0

        # Print header
        printf "%-25s %-45s %s\n" "NAME" "CREATED" "STATUS"

        # Format the captured session list
        print -r -- "$sessions" | awk -F'[][]' '{
          name = $1
          created = $3
          status = $5
          gsub(/^ +| +$/, "", name)
          gsub(/^ +| +$/, "", created)
          gsub(/^ +| +$/, "", status)
          gsub(/Created /, "", created)
          gsub(/ ago/, "", created)
          printf "%-25s %-45s %s\n", name, created, status
        }'
      }

      # Launch Claude Code with a named session: `ccn dev APPO11Y 5028` becomes
      # the session name "[DEV] APPO11Y 5028". Without a name the CLI invents a
      # lowercase phrase, and a job list full of those is unscannable. The tag
      # vocabulary lives in ~/.claude/CLAUDE.md; `/rename` fixes one after the
      # fact. No ''${...} in here -- Nix would eat it before zsh ever sees it.
      ccn() {
        local tag subject
        case "$1" in
          dev|DEV)           tag="DEV" ;;
          note|NOTE)         tag="NOTE" ;;
          research|RESEARCH) tag="RESEARCH" ;;
          ops|OPS)           tag="OPS" ;;
          plan|PLAN)         tag="PLAN" ;;
          -h|--help)
            print -r -- 'Usage: ccn <dev|note|research|ops|plan> <subject>'
            print -r -- 'Launches Claude Code named "[TAG] Subject".'
            print -r -- 'Tag meanings: ~/.claude/CLAUDE.md'
            return 0 ;;
          "")
            print -ru2 -- 'ccn: needs a tag (dev, note, research, ops, plan)'
            return 1 ;;
          *)
            print -ru2 -- "ccn: unknown tag '$1' (dev, note, research, ops, plan)"
            return 1 ;;
        esac
        shift
        subject="$*"
        if [[ -z "$subject" ]]; then
          print -ru2 -- "ccn: $tag needs a subject"
          return 1
        fi
        command claude -n "[$tag] $subject"
      }

      # Homebrew goes LAST on PATH.
      #
      # nix-homebrew's /etc/zshrc integration already runs `brew shellenv`, which
      # PREPENDS /opt/homebrew/bin (and this file used to prepend it a second time,
      # hence the duplicate entry). That ordering is how an orphaned npm `tsc` stub
      # in the brew prefix came to shadow the TypeScript declared in packages.nix --
      # lib.hiPrio only breaks ties inside the nix profile, it cannot beat PATH order.
      #
      # `typeset -U` also collapses the duplicate entries.
      ${lib.optionalString isDarwin ''
      typeset -U path
      path=(''${path:#/opt/homebrew/bin})
      path=(''${path:#/opt/homebrew/sbin})
      path+=(/opt/homebrew/bin /opt/homebrew/sbin)
      ''}

      # Obsidian CLI
      export PATH="$PATH:/Applications/Obsidian.app/Contents/MacOS"

      # Honeycomb shell helpers (kgo, awslogin, awsrw, hnyui, ...). Installed by
      # hound's tools/hnytools/install.sh, which only runs on the work Mac --
      # guarded so the personal machine skips it.
      [ -f ~/.hnytools/hnytools.sh ] && . ~/.hnytools/hnytools.sh

      # Greet new top-level windows with a way into a Zellij session. Over SSH
      # or mosh that is Zellij's welcome screen, a picker for attaching to,
      # resurrecting or creating a session; detaching from it, or leaving it
      # with Ctrl c, drops back to this shell. Locally it is just the list.
      # Skipped inside Zellij (every pane would rerun it), in non-interactive
      # shells, and in Zed. Zed also runs an interactive shell with no terminal
      # to read the environment, and a welcome screen there is orphaned.
      if [[ -z "$ZELLIJ" && -z "$ZED_TERM" ]] && [[ -o interactive && -t 0 && -t 1 ]] && (( $+commands[zellij] )); then
        if [[ -n "$SSH_CONNECTION" ]] || [[ "$(ps -o comm= -p $PPID 2>/dev/null)" == mosh-server* ]]; then
          zellij -l welcome
        else
          zls
        fi
      fi
    '';

    # Profile extra (runs at login)
    profileExtra = ''
      # Add custom paths
      export PATH="${config.home.homeDirectory}/.local/bin:$PATH"
      export PATH="${config.home.homeDirectory}/go/bin:$PATH"

    '';
  };

  # FZF integration
  programs.fzf = {
    enable = true;
    enableZshIntegration = true;
    defaultCommand = "rg --files --hidden --follow --glob '!.git/'";
    defaultOptions = [ "--height=40%" "--layout=reverse" "--border" ];
    # Atuin owns Ctrl-R. Both integrations bind it and atuin is sourced last,
    # so atuin already won -- but only as a side effect of ordering, which is
    # what home-manager warns about. Empty disables fzf's binding and makes the
    # existing outcome explicit. Needs fzf >= 0.66 to be honoured; 0.74 here.
    historyWidget.command = "";
  };

  # Atuin shell history
  programs.atuin = {
    enable = true;
    enableZshIntegration = true;
    settings = {
      auto_sync = true;
      sync_frequency = "5m";
      search_mode = "fuzzy";
      filter_mode = "global";
      style = "compact";
    };
  };

  # Bat (cat replacement)
  programs.bat = {
    enable = true;
    config = {
      theme = "base16";
    };
  };

  # Eza (ls replacement). The zsh integration aliases ls, la, lt and lla
  # (ll is overridden in shellAliases above), and these options apply to all of
  # them. Icons need a Nerd Font; Ghostty bundles the symbols. "auto" drops
  # them when output is piped.
  programs.eza = {
    enable = true;
    git = true;
    icons = "auto";
    extraOptions = [ "--group-directories-first" ];
  };

  # Direnv for per-project environments
  programs.direnv = {
    enable = true;
    enableZshIntegration = true;
    nix-direnv.enable = true;
  };

  # Per-project runtime versions from `.tool-versions` / `.go-version` / `.nvmrc`.
  # Repos that pin tools (e.g. honeycombio/hound) get those versions instead of
  # the ones in packages.nix -- mise's shims sit ahead of this profile on PATH.
  # Without the zsh integration mise installs the pinned runtimes but nothing
  # ever selects them, so hound would silently build against the profile's node.
  #
  # Do NOT also install asdf: hound's .envrc aborts when both are present,
  # because whichever hooked the shell last silently wins.
  #
  # Only the work Mac needs this, so `enable` is left at its default (false)
  # here and switched on per host in flake.nix (`miseHosts`).
  programs.mise = {
    enableZshIntegration = true;
    package = pkgs.callPackage ../packages/mise.nix { };
    globalConfig.settings = {
      idiomatic_version_file_enable_tools =
        [ "go" "node" "python" "terraform" "uv" ];
      # Nix owns upgrades (see ../packages/mise.nix); mise can't self-update here.
      disable_update_warning = true;
    };
  };
}
