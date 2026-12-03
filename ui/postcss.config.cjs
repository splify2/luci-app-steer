module.exports = {plugins:[{postcssPlugin:'scope-andromeda-font-variables',Rule(rule){if(rule.selector===':root' && rule.source.input.file?.endsWith('/tokens/fonts.css'))rule.selector='.steer-ui'}}]}
