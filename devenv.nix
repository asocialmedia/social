{ pkgs, ... }:

let
  bun-1_5 = pkgs.bun.overrideAttrs (oldAttrs: rec {
    pname = "bun";
    version = "1.5.0";
    src = pkgs.fetchurl {
      url = "https://github.com/oven-sh/bun/releases/download/bun-v${version}/bun-linux-x64.zip";
      sha256 = "13ivad1jr0ms3np8kj3rn61w6l9qfnppf68zyh5xvhqj63a710m8";
    };
  });

  desktop-libs = with pkgs; [
    stdenv.cc.cc.lib
    dbus
    glib
    nspr
    nss
    at-spi2-core
    cups
    cairo
    pango
    gtk3
    libx11
    libxcomposite
    libxdamage
    libxext
    libxfixes
    libxrandr
    libxcb
    mesa
    libgbm
    expat
    libxkbcommon
    udev
    alsa-lib
    libpulseaudio
    zlib
    libpng
    libdrm
    libxi
    libxkbfile
    util-linux
    libbsd
    libsm
    libice
    libxcb-cursor
    libxcb-wm
    libxcb-image
    libxcb-keysyms
    libxcb-render-util
    libxcb-util
  ];
in

{
  packages = with pkgs; [
    rustup
    pkg-config
    gnumake
    rust-analyzer
    actionlint
    cmake
    nasm
    taplo
    bacon
    k6
    postgresql_19
    redis
    git
    curl
    openssl
    prisma-engines
    stdenv.cc.cc.lib
    watchman
    android-tools
    jdk17
    dotslash
  ];

  languages.javascript = {
    enable = true;
    bun.enable = true;
    bun.package = bun-1_5;
    bun.install.enable = true;
    lsp.enable = true;
  };
  languages.typescript.enable = true;

  env = {
    PRISMA_SCHEMA_ENGINE_BINARY = "${pkgs.prisma-engines}/bin/schema-engine";
    PKG_CONFIG_PATH = "${pkgs.openssl.dev}/lib/pkgconfig";
    SSL_CERT_FILE = "/etc/ssl/certs/ca-certificates.crt";
    SSL_CERT_DIR = "/etc/ssl/certs";
    JAVA_HOME = "${pkgs.jdk17.home}";
  };

  scripts = {
    db-gen.exec = "bun run db:gen";
    db-push.exec = "bun run db:push";
    db-studio.exec = "bun run --filter=@asm/db studio";
    dev.exec = "bun run dev";
    check.exec = "bun run check";
    check-types.exec = "bun run check-types";
    rust-watch.exec = "bacon --config-toml \"$(cat config/rust/bacon.toml)\" \"$@\"";
    rust-test.exec = "cargo test --workspace --locked";
    rust-fmt.exec = "cargo fmt --all && taplo fmt --config config/rust/taplo.toml";
    rust-check.exec = "bash scripts/hooks/rust-config.sh && cargo clippy --locked --workspace --all-targets -- -D warnings";
    mob.exec = "bun run mob";
    mob-emu.exec = "bun run mob:emu";
  };

  enterShell = ''
    # Native Node addons dlopen libstdc++ by soname, and React Native DevTools
    # and Android Emulator (qemu) require Desktop/Audio/Graphics runtime libraries on NixOS.
    export LD_LIBRARY_PATH="${pkgs.lib.makeLibraryPath desktop-libs}''${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
    export QT_QPA_PLATFORM="xcb"

    if [ -x "${pkgs.prisma-engines}/bin/prisma-fmt" ]; then
      export PRISMA_FMT_BINARY="${pkgs.prisma-engines}/bin/prisma-fmt"
    fi

    if [ -z "$ANDROID_HOME" ] && [ -d "$HOME/Android/Sdk" ]; then
      export ANDROID_HOME="$HOME/Android/Sdk"
      export PATH="$ANDROID_HOME/emulator:$ANDROID_HOME/platform-tools:$PATH"
    fi
  '';

  dotenv.disableHint = true;
}
