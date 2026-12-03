.DEFAULT_GOAL := packages
.PHONY: packages ipk apk test

packages:
	./ci/build-package.sh all

ipk apk:
	./ci/build-package.sh $@

test:
	npm --prefix ui test
