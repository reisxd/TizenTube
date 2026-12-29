// The build embeds the local mod so standalone installations use the same player.
const source = require('../player.json');
module.exports = '<script>' + source.replace(/<\/script/gi, '<\\/script').replace(/\0/g, '\\x00') + '</script>';
