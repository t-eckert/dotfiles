# mise - per-project runtime version manager, prebuilt release binary.
#
# nixpkgs lags upstream (2026.10.17 on master as of 2026-11-09), and hound's
# mise.toml sets `min_version = "2026.10.21"`: an older mise refuses to load it,
# so hound gets no pinned go/node/python at all. Replace this with
# `pkgs.mise` once nixpkgs catches up to hound's min_version.
#
# To bump: set version, then re-hash each platform with
#   nix store prefetch-file --json --hash-type sha256 \
#     https://github.com/jdx/mise/releases/download/v<version>/mise-v<version>-<platform>.tar.gz
# and check each against the release's SHASUMS256.txt.
{ lib, stdenv, fetchurl, autoPatchelfHook }:

let
  version = "2026.11.4";

  platforms = {
    aarch64-darwin = {
      asset = "macos-arm64";
      hash = "sha256-03wBOJsJGKGbv3Y+6O0znlM+69soG+SRHprXHQC1FHc=";
    };
    x86_64-darwin = {
      asset = "macos-x64";
      hash = "sha256-uKdPZ3q6ao5BjIKHDCMhpWM5HoKLCiR09hSX4oARd94=";
    };
    aarch64-linux = {
      asset = "linux-arm64";
      hash = "sha256-4WgkiHHNT5WLsVl9x00D7GVjS7VL9JyA27eZmnuohHE=";
    };
    x86_64-linux = {
      asset = "linux-x64";
      hash = "sha256-6WUuzcmsmQZiuoNGsrPala2ciQ7XN2jqRnXvch3O834=";
    };
  };

  inherit (stdenv.hostPlatform) system;

  platform = platforms.${system} or (throw "mise: no release binary for ${system}");

in stdenv.mkDerivation {
  pname = "mise";
  inherit version;

  src = fetchurl {
    url = "https://github.com/jdx/mise/releases/download/v${version}/mise-v${version}-${platform.asset}.tar.gz";
    inherit (platform) hash;
  };

  nativeBuildInputs = lib.optionals stdenv.hostPlatform.isLinux [ autoPatchelfHook ];

  installPhase = ''
    runHook preInstall
    install -Dm755 bin/mise $out/bin/mise
    if [ -d man ]; then
      mkdir -p $out/share
      cp -r man $out/share/man
    fi
    runHook postInstall
  '';

  doInstallCheck = true;
  installCheckPhase = ''
    $out/bin/mise --version
  '';

  meta = {
    description = "Dev tools, env vars, and task runner";
    homepage = "https://mise.jdx.dev";
    license = lib.licenses.mit;
    mainProgram = "mise";
    platforms = lib.attrNames platforms;
    sourceProvenance = [ lib.sourceTypes.binaryNativeCode ];
  };
}
