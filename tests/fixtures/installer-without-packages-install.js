/**
 *
 * Reldens - Installer Without Packages Install
 *
 */

const { Installer } = require('../../lib/installer');

class InstallerWithoutPackagesInstall extends Installer
{

    checkedPackages = [];

    async checkAndInstallPackages(requiredPackages)
    {
        this.checkedPackages.push(...requiredPackages);
        return true;
    }

}

module.exports.InstallerWithoutPackagesInstall = InstallerWithoutPackagesInstall;
