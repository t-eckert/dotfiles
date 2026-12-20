# ant - Anthropic's CLI for the Claude API and Console (not in nixpkgs).
#
# Built from source rather than from release binaries: upstream publishes no
# macOS binaries (macOS installs through its Homebrew tap), so a release
# download would leave the Mac without it.
#
# To bump: set version, set both hashes to lib.fakeHash, build, and copy each
# hash from the mismatch error in turn.
{ lib, buildGoModule, fetchFromGitHub, installShellFiles }:

buildGoModule rec {
  pname = "ant";
  version = "2.22.0";

  src = fetchFromGitHub {
    owner = "anthropics";
    repo = "anthropic-cli";
    rev = "v${version}";
    hash = "sha256-fWzBx1FasLzfUAAcRw4WmLu84M9HBzh+/MHfhQUTeCM=";
  };

  vendorHash = "sha256-J/QQByRRONALWQApTuSBANvDvLJUQh53DVAX1crGKxI=";

  subPackages = [ "cmd/ant" ];

  env.CGO_ENABLED = 0;
  ldflags = [ "-s" "-w" ];

  nativeBuildInputs = [ installShellFiles ];

  postInstall = ''
    installShellCompletion --cmd ant \
      --bash <($out/bin/ant @completion bash) \
      --zsh <($out/bin/ant @completion zsh) \
      --fish <($out/bin/ant @completion fish)
    $out/bin/ant @manpages -o man
    installManPage man/man1/*
  '';

  doInstallCheck = true;
  installCheckPhase = ''
    $out/bin/ant --version
  '';

  meta = {
    description = "Anthropic's CLI for the Claude API and Console";
    homepage = "https://github.com/anthropics/anthropic-cli";
    license = with lib.licenses; [ asl20 mit ];
    mainProgram = "ant";
  };
}
