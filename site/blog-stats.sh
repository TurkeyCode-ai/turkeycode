#!/bin/sh
# blog-stats.sh: blog views per post and source, from the blog view log.
#
# Usage:
#   sh blog-stats.sh [logfile]          views per post, then per post and source
#   sh blog-stats.sh --daily [logfile]  views per UTC day and post
#
# The log path is the first non-flag argument, else $BLOG_LOG_FILE, else
# /data/blog.log. Line format: <ISO-8601 UTC timestamp> <post slug> <source>.
# Only views by people are logged (no crawlers, no HEAD requests). The slug
# 'services' is a /services/ view and 'book' a Book a build call click,
# 'play' a click on a Play TurkeyMan link. Lines with source 'game' are
# milestones the game itself reported (game-load, game-start, game-clear-<district>, game-ending).
daily=0; file=
for a in "$@"; do
  case "$a" in --daily) daily=1 ;; *) [ -z "$file" ] && file="$a" ;; esac
done
file="${file:-${BLOG_LOG_FILE:-/data/blog.log}}"
[ -s "$file" ] || { echo "no blog views yet ($file)"; exit 0; }
if [ "$daily" = 1 ]; then
  awk 'NF==3 { print substr($1,1,10), $2 }' "$file" | sort | uniq -c | awk '{ printf "%s  %6d  %s\n", $2, $1, $3 }'
  exit 0
fi
echo "Views per post:"
awk 'NF==3 && $3!="game" { print $2 }' "$file" | sort | uniq -c | sort -rn | awk '{ printf "  %6d  %s\n", $1, $2 }'
echo
echo "Views per post and source:"
awk 'NF==3 && $3!="game" { print $2, $3 }' "$file" | sort | uniq -c | sort -k2,2 -k1,1rn | awk '{ printf "  %6d  %-40s %s\n", $1, $2, $3 }'
echo
echo "Services page ('services' = page views, 'book' = Book a build call clicks):"
awk 'NF==3 && $2=="services" { v++ } NF==3 && $2=="book" { b++ }
  END { printf "  views=%d  book clicks=%d  rate=%s\n", v, b, (v ? sprintf("%.1f%%", 100*b/v) : "n/a") }' "$file"
echo
echo "TurkeyMan ('play' = Play TurkeyMan clicks on this site; the rest are reported by the game):"
awk 'NF==3 && $2=="play" { p++ } END { printf "  play clicks=%d\n", p }' "$file"
awk 'NF==3 && $3=="game" { sub(/^game-/, "", $2); print $2 }' "$file" | sort | uniq -c | sort -rn | awk '{ printf "  %6d  %s\n", $1, $2 }'
