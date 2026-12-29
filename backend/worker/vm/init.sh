#!/bin/sh
export PATH=/usr/local/bin:/opt/sdcc/bin:/usr/bin:/bin:/usr/sbin:/sbin LANG=C HOME=/job/tmp TMPDIR=/job/tmp
mount -t proc proc /proc
mount -t sysfs sys /sys
mount /dev/vdb /job
mkdir -p /job/tmp /job/ccache
: > /job/steps
chown 1000:1000 /job /job/tmp /job/ccache /job/steps /dev/vdc
mount --bind /job/tmp /tmp
printf 'cache_dir = /job/ccache\nhash_dir = false\ncompiler_check = none\nsloppiness = include_file_mtime,include_file_ctime,time_macros\n' > /job/ccache.conf
if [ -b /dev/vdd ]; then
  mount -o ro /dev/vdd /prepared
fi
if [ -d /prepared/crate ]; then
  mkdir -p /job/upper /job/overlay
  chown 1000:1000 /job/upper
  mount -t overlay overlay -o lowerdir=/prepared,upperdir=/job/upper,workdir=/job/overlay /work
else
  mount --bind /job /work
fi
if [ -d /job/archives ]; then
  mkdir -p /job/unpacked /job/arduino
  chown 1000:1000 /job/unpacked /job/arduino
  mount --bind /opt/arduino/libraries /builtin
  mount --bind /job/arduino /opt/arduino/libraries
fi
if [ -d /prepared/objects ]; then
  echo "remote_storage = file:/prepared/objects|read-only" >> /job/ccache.conf
elif [ -d /job/objects ]; then
  chown 1000:1000 /job/objects
  echo "remote_storage = file:/job/objects" >> /job/ccache.conf
fi
[ -f /etc/ccache.conf ] && mount --bind /job/ccache.conf /etc/ccache.conf
chmod 644 /job/request.json
cd /app
setpriv --reuid 1000 --regid 1000 --clear-groups node --experimental-strip-types --no-warnings backend/worker/src/guest.ts /job/request.json /dev/vdc
sync
echo b > /proc/sysrq-trigger
