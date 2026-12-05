# Dotfiles agent guide

Each top-level directory is a GNU stow package. Link new files into `$HOME` with `stow -v -t ~ PACKAGE` (dry-run with `-n`), never `ln -s`.
