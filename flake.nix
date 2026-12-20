{
  description = "Thomas Eckert's dotfiles";

  inputs = {
    # Core nixpkgs - using unstable for latest packages
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";

    # Home Manager for dotfile management
    home-manager = {
      url = "github:nix-community/home-manager";
      inputs.nixpkgs.follows = "nixpkgs";
    };

    # nix-darwin for macOS system configuration
    darwin = {
      url = "github:LnL7/nix-darwin";
      inputs.nixpkgs.follows = "nixpkgs";
    };

    # Flake utilities
    flake-utils.url = "github:numtide/flake-utils";

    # Git diff viewer
    hunk.url = "github:modem-dev/hunk/v0.23.0";

    # Homebrew installation manager.
    #
    # nix-darwin's `homebrew` module manages only the *contents* of the Brewfile
    # and drives whatever `brew` binary happens to be on the system -- which the
    # official installer keeps self-updating. nix-homebrew owns the installation
    # itself, so the Homebrew version becomes a declared fact of this flake.
    nix-homebrew = {
      url = "github:zhaofengli/nix-homebrew";

      # Without this, nix-homebrew's own `brew-src` pin is fetched too and we
      # end up with two copies of the Homebrew source in the lock.
      inputs.brew-src.follows = "brew-src";
    };

    # The Homebrew version. THIS is the knob: bump the tag to upgrade Homebrew,
    # then `task rebuild`. nix/darwin reads the tag back out of flake.lock, so
    # the version lives here and nowhere else.
    brew-src = {
      url = "github:Homebrew/brew/7.0.1";
      flake = false;
    };

    # Taps, pinned as sources because nix-homebrew.mutableTaps is false.
    # homebrew-core and homebrew-cask are deliberately absent: without them
    # Homebrew resolves formulae through its JSON API, which is the current
    # (untapped) state of the machine and avoids vendoring two huge repos.
    homebrew-services = {
      url = "github:Homebrew/homebrew-services";
      flake = false;
    };
    redpanda-tap = {
      url = "github:redpanda-data/homebrew-tap";
      flake = false;
    };
    launchdarkly-tap = {
      url = "github:launchdarkly/homebrew-tap";
      flake = false;
    };
    clerk-tap = {
      url = "github:clerk/homebrew-stable";
      flake = false;
    };
  };

  outputs = { self, nixpkgs, home-manager, darwin, flake-utils, hunk
            , nix-homebrew, brew-src, homebrew-services, redpanda-tap
            , launchdarkly-tap, clerk-tap }:
    let
      # Supported systems
      supportedSystems = [ "x86_64-linux" "aarch64-linux" "aarch64-darwin" ];

      # Helper to generate attrs for each system
      forAllSystems = nixpkgs.lib.genAttrs supportedSystems;

      # Get pkgs for a specific system
      pkgsFor = system: import nixpkgs {
        inherit system;
        config.allowUnfree = true;
        overlays = nixpkgs.lib.optional (nixpkgs.lib.hasSuffix "darwin" system) darwinOverlay;
      };

      # Package fixes that only macOS needs. Kept off Linux so its builds still
      # come from cache.nixos.org instead of being rebuilt locally.
      darwinOverlay = final: prev: {
        # atuin 18.23.0 isn't cached for our nixpkgs rev on aarch64-darwin, so
        # every Mac compiles it, and its end-to-end PTY tests (e2e_capture,
        # e2e_pty) time out in a local `darwin-rebuild build`. Skipping one
        # (2026-10-18) only exposed 13 more in e2e_pty. Hydra's darwin build
        # runs and passes them, so drop the test phase here instead of
        # skipping tests one at a time. Remove this once a cached build exists.
        atuin = prev.atuin.overrideAttrs (_: { doCheck = false; });

        # flyctl 0.5.28's TestVersionWithoutHostname (hostname_darwin_test.go)
        # runs `sandbox-exec`, which macOS refuses inside the Nix build sandbox
        # ("sandbox_apply: Operation not permitted"), so it can never pass here.
        # go test honours only the last -skip, so fold it into nixpkgs' existing
        # skip pattern rather than appending a second flag. Added 2026-12-16;
        # remove once nixpkgs skips it.
        flyctl = prev.flyctl.overrideAttrs (old:
          let
            lib = prev.lib;
            isSkip = lib.hasPrefix "-skip=";
            flags = old.checkFlags or [ ];
            skips = map (lib.removePrefix "-skip=") (builtins.filter isSkip flags);
          in {
            checkFlags = (builtins.filter (f: !isSkip f) flags)
              ++ [ "-skip=${lib.concatStringsSep "|" (skips ++ [ "TestVersionWithoutHostname" ])}" ];
          });
      };

      # User configuration
      username = "thomaseckert";
      homeDirectory = system:
        if nixpkgs.lib.hasSuffix "darwin" system
        then "/Users/${username}"
        else "/home/${username}";

      # The pinned Homebrew source, labelled with its tag.
      #
      # Read back out of flake.lock rather than written literally so the version
      # has exactly one home: the `brew-src` URL in `inputs` above. Bumping the
      # tag there and re-locking is the whole upgrade procedure.
      #
      # nix-homebrew embeds this `version` into brew.sh during its patch phase,
      # which is what lets `brew --version` report a number at all -- the Nix
      # store copy has no .git for Homebrew to interrogate.
      brewVersion =
        (builtins.fromJSON (builtins.readFile ./flake.lock)).nodes.brew-src.original.ref;
      brewPackage = brew-src // {
        name = "brew-${brewVersion}";
        version = brewVersion;
      };

      # Hostnames that should receive the macOS system configuration.
      #
      # `darwin-rebuild switch --flake .` looks up
      # `darwinConfigurations.$(hostname -s)`. macOS derives that name from the
      # account's full name during setup, so it is NOT stable across machines --
      # one Mac ends up "Thomas-MacBook-Pro" and another "Thomass-MacBook-Pro".
      # Listing every name here means a bare `--flake .` works on all of them.
      darwinHosts = [
        "Thomas-MacBook-Pro"   # personal
        "Thomass-MacBook-Pro"  # work (macOS generated the possessive form)
      ];

      # Claude Code profile per host (see nix/home/claude.nix). Unlisted hosts,
      # including the `default` alias, get null: nothing managed.
      claudeProfiles = {
        "Thomas-MacBook-Pro" = "personal";
        "Thomass-MacBook-Pro" = "work";
      };

      # Hosts that get mise (see nix/home/shell.nix). Only work repos pin
      # runtimes through it; elsewhere Go/Node come straight from the profile.
      miseHosts = [ "Thomass-MacBook-Pro" ];

      # Builds the macOS system configuration for a given hostname.
      #
      # `hostName = null` produces a config that leaves the machine's name
      # alone -- used by the `default` alias for machines not yet listed above.
      mkDarwinSystem = hostName: darwin.lib.darwinSystem {
        system = "aarch64-darwin";
        specialArgs = {
          inherit self username hostName brewPackage homebrew-services
            redpanda-tap launchdarkly-tap clerk-tap;
        };
        modules = [
          ./nix/darwin
          # nix-darwin builds its own pkgs rather than using pkgsFor, and Home
          # Manager reuses them (useGlobalPkgs), so the overlay goes in here too.
          { nixpkgs.overlays = [ darwinOverlay ]; }
          nix-homebrew.darwinModules.nix-homebrew
          home-manager.darwinModules.home-manager
          {
            home-manager = {
              useGlobalPkgs = true;
              useUserPackages = true;
              backupFileExtension = "backup";
              extraSpecialArgs = {
                inherit self hunk;
                isDarwin = true;
                isLinux = false;
              };
              users.${username} = {
                imports = [ ./nix/home ];
                claude.profile =
                  if hostName == null then null else claudeProfiles.${hostName} or null;
                programs.mise.enable = builtins.elem hostName miseHosts;
                # Kept outside this public repo; create it on the personal Mac.
                claude.personal.claudeMd = "/Users/${username}/.config/claude-personal/CLAUDE.md";
              };
            };
          }
        ];
      };

    in {
      # ============================================================
      # Packages - Go CLI tools
      # ============================================================
      packages = forAllSystems (system:
        let pkgs = pkgsFor system;
        in {
          # Individual tools
          dotfiles-tools = pkgs.callPackage ./nix/packages/go-tools.nix { };

          # mq - jq for Markdown (not yet in nixpkgs)
          mq = pkgs.callPackage ./nix/packages/mq.nix { };

          # rwx - RWX CI CLI (not in nixpkgs; prebuilt release binary)
          rwx = pkgs.callPackage ./nix/packages/rwx.nix { };

          # ant - Anthropic's Claude API / Console CLI (not in nixpkgs)
          ant = pkgs.callPackage ./nix/packages/ant.nix { };

          # Default package
          default = self.packages.${system}.dotfiles-tools;

          # Kubernetes tools volume
          k8s-tools-volume = pkgs.callPackage ./nix/kubernetes/default.nix {
            inherit (self.packages.${system}) dotfiles-tools;
          };
        }
      );

      # ============================================================
      # Development Shell
      # ============================================================
      devShells = forAllSystems (system:
        let pkgs = pkgsFor system;
        in {
          default = pkgs.callPackage ./nix/packages/devshell.nix { };
        }
      );

      # ============================================================
      # Home Manager Configurations
      # ============================================================
      homeConfigurations = {
        # macOS configuration (full dev setup)
        "thomaseckert@macos" = home-manager.lib.homeManagerConfiguration {
          pkgs = pkgsFor "aarch64-darwin";
          extraSpecialArgs = {
            inherit self hunk;
            isDarwin = true;
            isLinux = false;
          };
          modules = [
            ./nix/home
            {
              home = {
                username = username;
                homeDirectory = homeDirectory "aarch64-darwin";
                stateVersion = "24.05";
              };
            }
          ];
        };

        # Linux configuration (for Spark containers)
        "thomaseckert@linux" = home-manager.lib.homeManagerConfiguration {
          pkgs = pkgsFor "x86_64-linux";
          extraSpecialArgs = {
            inherit self hunk;
            isDarwin = false;
            isLinux = true;
          };
          modules = [
            ./nix/linux
            {
              home = {
                username = username;
                homeDirectory = homeDirectory "x86_64-linux";
                stateVersion = "24.05";
              };
            }
          ];
        };
      };

      # ============================================================
      # Darwin (macOS) System Configurations
      # ============================================================
      # Every hostname in `darwinHosts` gets the same Apple Silicon config, and
      # each one pins its own machine name declaratively (see nix/darwin), so
      # after the first switch the machine and the flake agree.
      #
      # `default` is a hostname-independent escape hatch for a machine whose
      # name is not in the list yet:
      #
      #   sudo darwin-rebuild switch --flake .#default
      #
      # If the work and personal machines ever need to diverge, replace the
      # genAttrs line with explicit entries that pass different module lists.
      darwinConfigurations =
        nixpkgs.lib.genAttrs darwinHosts mkDarwinSystem
        // { default = mkDarwinSystem null; };

      # ============================================================
      # Flake checks
      # ============================================================
      checks = forAllSystems (system:
        let pkgs = pkgsFor system;
        in {
          # Verify Go tools build
          go-tools = self.packages.${system}.dotfiles-tools;
        }
      );
    };
}
