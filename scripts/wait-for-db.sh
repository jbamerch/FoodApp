#!/bin/sh
set -e

host="$1"
shift

if [ -f .env ]; then
  export $(grep -v '^#' .env | xargs)
fi

MYSQL_PORT_EFFECTIVE=${MYSQL_PORT:-3306}
echo "Waiting for $host on port $MYSQL_PORT_EFFECTIVE..."

until nc -z "$host" "$MYSQL_PORT_EFFECTIVE"; do
  >&2 echo "MySQL at $host:$MYSQL_PORT_EFFECTIVE is unavailable - sleeping"
  sleep 1
done

>&2 echo "MySQL is up - executing command: $@"
exec sh -c "$*"
