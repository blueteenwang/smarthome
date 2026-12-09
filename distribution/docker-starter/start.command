#!/bin/sh
cd "$(dirname "$0")" || exit 1
./start.sh "$@"
result=$?
if [ "$result" -ne 0 ];then printf '\n按回车关闭窗口…';read -r answer;fi
exit "$result"
