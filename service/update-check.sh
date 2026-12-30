#!/bin/sh
# Tailscale Manager: background loop for the daily update check.
# Linked from /var/lib/webosbrew/init.d/tailscale-manager by the app.
#
# The service checks at most once a day, but shows its notifications only
# when the TV is turned on ({"powerOn":true}): at boot, or back from standby.
# "update-check.sh now" (started by the app, while somebody uses the TV)
# does not count as turning it on.
SERVICE_ID=com.github.garmirfandel.tailscale.service
SERVICE_DIR=/media/developer/apps/usr/palm/services/$SERVICE_ID
PIDFILE=/tmp/tailscale-manager-checker.pid
if [ ! -d "$SERVICE_DIR" ]; then exit 0; fi
if [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then exit 0; fi

sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$SERVICE_DIR/package.json" > /tmp/tailscale-manager-checker.version

check() { luna-send -n 1 -w 120000 luna://$SERVICE_ID/backgroundCheck "$1" 2>/dev/null; }

# on | off | nothing (a webOS without this method)
screen() {
  case "$(luna-send -n 1 -w 5000 luna://com.webos.service.tvpower/power/getPowerState '{}' 2>/dev/null)" in
    *Standby*|*Suspend*|*"Power Off"*) echo off ;;
    *'"state"'*) echo on ;;
  esac
}

# The exit node in use is offline ("ExitNodeStatus" is there only while one is
# set). Asks the command line first: starting the service each time costs more.
# Says "offline", or "silent" when tailscaled found that it does not answer:
# that takes it a minute already, and the servers may still call it online.
exit_state() {
  st=$(/media/developer/bin/tailscale status --json --peers=false 2>/dev/null | tr -d ' \n')
  case "$st" in *'"BackendState":"Running"'*) ;; *) return ;; esac
  case "$st" in *'"ExitNodeStatus":{'*) ;; *) return ;; esac
  case "$st" in *electedexitnode*hasnotresponded*) echo silent; return ;; esac
  if echo "$st" | grep -q '"ExitNodeStatus":{[^}]*"Online":false'; then echo offline; fi
}

# The network may need a while: try again when the service asks to.
turned_on() {
  for wait in 20 60 120; do
    sleep $wait
    case "$(check '{"powerOn":true}')" in *'"retry":true'*) ;; *) return ;; esac
  done
}

(
  was=on
  if [ "$1" != now ]; then
    sleep 40
    if [ "$(screen)" = off ]; then was=off; else turned_on; fi
  fi
  loops=0
  offline=0 # checks in a row with the exit node offline; 99: already told
  last=$(date +%s)
  while [ -d "$SERVICE_DIR" ]; do
    sleep 30
    # sleep stands still in standby, the clock does not.
    now=$(date +%s); gap=$((now - last))
    is=$(screen)
    if [ "$is" = off ]; then
      was=off
    elif [ $was = off ] || [ $gap -gt 300 ]; then
      was=on
      turned_on
    fi
    last=$(date +%s)
    loops=$((loops + 1))
    # About a minute offline: say it, once. Not while the TV is off.
    exit_is=
    if [ "$is" != off ]; then exit_is=$(exit_state); fi
    if [ -z "$exit_is" ]; then
      offline=0
    elif [ $offline -lt 99 ]; then
      offline=$((offline + 1))
      if [ $exit_is = silent ]; then offline=3; fi
      if [ $offline -ge 3 ]; then
        case "$(luna-send -n 1 -w 30000 luna://$SERVICE_ID/exitNodeOffline '{}' 2>/dev/null)" in *'"done"'*) offline=99 ;; esac
      fi
    fi
    if [ $((loops % 120)) = 0 ]; then check '{}' >/dev/null; fi
  done
) </dev/null >/dev/null 2>&1 &
echo $! > "$PIDFILE"
