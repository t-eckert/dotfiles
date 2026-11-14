# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Setup and Installation

- **Initial setup**: Run `./install.sh` to install Nix and apply configuration
- **Apply config**: `sudo darwin-rebuild switch --flake .` (or `reload-nix` alias). Activation must run as root; without `sudo` it fails with "system activation must now be run as root". Note `darwin-rebuild build` does *not* need root.
- **Install tools only**: `go install ./tools/*`
- **Run all tests**: `go test ./...`
- **Test a specific tool**: `go test ./tools/[tool-name]/`

## Repository Structure

This is a personal dotfiles repository that manages development environment configuration across multiple MacOS systems.

### Configuration Files (`./config/`)
Application configurations deployed to `~/.config/` by home-manager via
`xdg.configFile` (see `nix/home/default.nix`). Note: stow is not used anywhere in
this repo despite older docs saying so.
- **nvim/**: Neovim configuration (lazy.nvim plugin manager, custom Lua modules)
- **ghostty/**: Terminal emulator configuration
- **zellij/**: Terminal multiplexer configuration
- **atuin/**: Shell history sync configuration
- **gh/**: GitHub CLI configuration
- **k9s/**: Kubernetes cluster management tool configuration
- **helm/**: Kubernetes package manager configuration

### Shell and Git Config
Generated declaratively, not symlinked from the repo root:
- Zsh: `nix/home/shell.nix` generates `~/.zshrc` (Oh My Zsh plugins, aliases; mise on the work Mac only, via `miseHosts` in flake.nix).
  There is no `.zshrc` file in this repo.
- Git: `nix/home/git.nix` generates `~/.config/git/config` and `~/.config/git/ignore`.
- `.editorconfig`: the repo-root file, linked to `~/.editorconfig` by `home.file`.

### Custom Tools (`./tools/`)
Go CLI utilities for development workflows. Each tool has its own directory with `main.go` and optional `README.md`.

### Nix Configuration (`./nix/`)
Nix flake configuration for declarative package management and system setup via nix-darwin and Home Manager.

## Go Module Structure

Single Go module (`github.com/t-eckert/dotfiles`) with tools as separate packages. Dependencies:
- `github.com/jedib0t/go-pretty/v6` for table formatting
- `github.com/stretchr/testify` for testing

## Development Patterns

- Tools follow a simple CLI pattern with `main.go` files
- Testing uses testify for assertions
- Configuration files use standard formats (TOML, YAML, KDL, Lua)
- Neovim configuration uses lazy.nvim with plugins organized by category (LSP, Git, UI, etc.)
