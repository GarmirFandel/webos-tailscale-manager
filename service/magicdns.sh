#!/bin/sh
# Tailscale Manager: runs magicdns-proxy.js and redirects the TV's DNS
# requests to it, only while it answers. Nothing here survives a reboot
# except $STATE, which says that the feature is on.
#
# $STATE: "trial" for the first 10 minutes after being turned on, then "on".
# A reboot during the trial counts as "it broke the TV": it stays off.
# $ERROR: why it turned itself off (restart | stopped | unsupported).
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
RUN=/tmp/tailscale-manager-magicdns
STATE=/var/lib/tailscale-manager/magicdns
ERROR=/var/lib/tailscale-manager/magicdns-error
CHAIN=tsm-magicdns
RESOLV=/etc/resolv.conf
RULE="-d 127.0.0.1/32 -p udp --dport 53 -j $CHAIN"
nat() { iptables -w 5 -t nat "$@" 2>/dev/null; }

# Only the redirect is IPv4 (these kernels have no IPv6 NAT): without ::1 in
# resolv.conf everybody asks 127.0.0.1, the same proxy.
fix_resolv() {
  grep -q '^nameserver[[:space:]]*::1' $RESOLV || return 0
  cp $RESOLV $RUN/resolv.orig
  grep -v '^nameserver[[:space:]]*::1' $RUN/resolv.orig > $RUN/resolv.new
  cat $RUN/resolv.new > $RESOLV
}

hook() {
  nat -N $CHAIN
  nat -F $CHAIN &&
  nat -A $CHAIN -p udp --sport 53531 -j RETURN &&
  nat -A $CHAIN -p udp -j DNAT --to-destination 127.0.0.1:53530 || return 1
  nat -C OUTPUT $RULE || nat -I OUTPUT $RULE || return 1
  fix_resolv
  touch $RUN/hooked
}

unhook() {
  rm -f $RUN/hooked
  while nat -D OUTPUT $RULE; do :; done
  nat -F $CHAIN; nat -X $CHAIN
  # Unless webOS wrote a new one in the meantime.
  [ -f $RUN/resolv.new ] && cmp -s $RUN/resolv.new $RESOLV && cat $RUN/resolv.orig > $RESOLV
  rm -f $RUN/resolv.new
}

if [ "$1" = unhook ]; then unhook; exit 0; fi

[ -f $STATE ] || exit 0
mkdir -p $RUN
if [ -f $RUN/pid ] && grep -q magicdns "/proc/$(cat $RUN/pid)/cmdline" 2>/dev/null; then exit 0; fi
echo $$ > $RUN/pid
if [ "$(cat $STATE)" = trial ] && [ ! -f $RUN/trial ]; then
  echo restart > $ERROR; rm -f $STATE $RUN/pid; exit 0
fi

# Copies in /tmp: an update or uninstall of the app replaces its folder.
DIR=$(dirname "$0")
[ "$DIR" = $RUN ] || cp "$DIR/magicdns.sh" "$DIR/magicdns-proxy.js" "$DIR/package.json" $RUN/
APP_DIR=/media/developer/apps/usr/palm/services/com.github.garmirfandel.tailscale.service

PROXY=
end() { unhook; [ -n "$PROXY" ] && kill -9 $PROXY 2>/dev/null; rm -f $RUN/pid; exit 0; }
give_up() { echo "$1" > $ERROR; rm -f $STATE; echo "gave up: $1" >> $RUN/log; end; }
trap end TERM INT
nap() { sleep "$1" & wait $!; }

fails=0
loops=0
while :; do
  rm -f $RUN/beat
  node $RUN/magicdns-proxy.js $RUN $$ >> $RUN/log 2>&1 &
  PROXY=$!
  last=; still=0
  while :; do
    nap 3
    loops=$((loops + 1))
    [ -f $STATE ] || end
    [ -d $APP_DIR ] || end
    # Counted in loops, not in seconds: standby stops both this and the proxy.
    beat=$(cat $RUN/beat 2>/dev/null)
    if [ "$beat" = "$last" ]; then still=$((still + 1)); else still=0; last=$beat; fi
    kill -0 $PROXY 2>/dev/null || break
    [ $still -ge 5 ] && break
    if [ ! -f $RUN/hooked ]; then
      if [ -n "$beat" ]; then hook || give_up unsupported; fi
    elif [ $((loops % 5)) = 0 ]; then
      nat -C OUTPUT $RULE || hook || give_up unsupported
      fix_resolv
    fi
    if [ $loops -ge 200 ] && [ "$(cat $STATE)" = trial ]; then echo on > $STATE; fi
    # An hour without problems: forget the old ones.
    [ $((loops % 1200)) = 0 ] && fails=0
  done
  unhook
  kill -9 $PROXY 2>/dev/null
  fails=$((fails + 1))
  echo "proxy stopped answering ($fails)" >> $RUN/log
  [ $fails -ge 3 ] && give_up stopped
  nap 5
done
