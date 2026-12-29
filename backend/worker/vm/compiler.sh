#!/bin/sh
for argument; do
  if [ "$argument" = -c ]; then
    echo >> /job/steps
    exec ccache "$0.real" "$@"
  fi
done
exec "$0.real" -wrapper /usr/local/bin/step "$@"
