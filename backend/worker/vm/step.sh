#!/bin/sh
case "$*" in
  */as\ *|*/collect2\ *|*--crate-name\ ___*|*-vV*) ;;
  *) echo >> /job/steps ;;
esac
exec "$@"
