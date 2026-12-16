# Receive "open this URL" requests from ardent-forge.
#
# ardent-forge is a headless box reached over Tailscale. Its `remote-open`
# command (its $BROWSER and xdg-open, in the t-eckert/ardent-forge repo,
# nix/remote-open.nix) SSHes here with a dedicated key so `gh repo view -w` and
# friends open in this Mac's browser.
#
# That key is pinned to a forced command, `open-url`, which accepts exactly one
# http(s) URL and runs `open` on it. `restrict` takes away the pty, port and
# agent forwarding, and `from=` only accepts the key from ardent-forge's tailnet
# addresses. A copy of the private key can open web pages and nothing else. This
# is the reason it goes through macOS's own sshd and not Tailscale SSH: Tailscale
# SSH has no forced command, so it would give the forge a full shell here.
#
# Personal Mac only. Turning this on starts Remote Login, which was off before;
# sshd is then limited to public keys from tailnet addresses.
{ config, pkgs, lib, username, hostName ? null, ... }:

let
  # The public half of ~/.ssh/mac-open on ardent-forge. Regenerate the two
  # together.
  forgeKey = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHUNAbUc3Zt6tv6TqKEyY/VHhUvCRAqJfBNKzKZc1RXO ardent-forge remote-open";

  # ardent-forge's tailnet addresses (`tailscale ip` on the forge).
  forgeAddresses = [ "100.80.227.62" "fd7a:115c:a1e0::ae3b:e33e" ];

  # sshd runs this in place of whatever the client asked for. What the client
  # asked for arrives in SSH_ORIGINAL_COMMAND and is never run by a shell; it is
  # only checked and handed to `open` as one argument.
  openUrl = pkgs.writeShellScriptBin "open-url" ''
    set -u
    url="''${SSH_ORIGINAL_COMMAND-}"

    refuse() {
      echo "open-url: $1" >&2
      exit 2
    }

    [ -n "$url" ] || refuse "no URL given"
    [ "''${#url}" -le 8192 ] || refuse "URL too long"
    case "$url" in
      http://* | https://*) ;;
      *) refuse "only http(s) URLs are opened" ;;
    esac
    if [[ "$url" =~ [[:space:][:cntrl:]] ]]; then
      refuse "URL contains whitespace or control characters"
    fi

    exec /usr/bin/open "$url"
  '';
in
{
  config = lib.mkIf (hostName == "Thomas-MacBook-Pro") {
    services.openssh.enable = true;

    # Tailnet only (IPv4 CGNAT range and Tailscale's IPv6 prefix), keys only,
    # this one user only. A Wi-Fi network sees port 22 open but can't log in.
    services.openssh.extraConfig = ''
      PasswordAuthentication no
      KbdInteractiveAuthentication no
      PermitRootLogin no
      AllowUsers ${username}@100.64.0.0/10 ${username}@fd7a:115c:a1e0::/48
    '';

    users.users.${username}.openssh.authorizedKeys.keys = [
      ''command="${openUrl}/bin/open-url",restrict,from="${lib.concatStringsSep "," forgeAddresses}" ${forgeKey}''
    ];
  };
}
