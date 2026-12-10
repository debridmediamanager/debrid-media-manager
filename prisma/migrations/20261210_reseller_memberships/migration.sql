-- CreateTable
CREATE TABLE `Reseller` (
    `id` VARCHAR(48) NOT NULL,
    `credentialHash` CHAR(64) NOT NULL,
    `balance` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `testMode` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `Reseller_credentialHash_key`(`credentialHash`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ResellerMembership` (
    `id` CHAR(16) NOT NULL,
    `resellerId` VARCHAR(48) NOT NULL,
    `externalId` VARCHAR(128) COLLATE utf8mb4_bin NOT NULL,
    `dmmApiKey` VARCHAR(68) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `revokedAt` DATETIME(3) NULL,

    UNIQUE INDEX `ResellerMembership_dmmApiKey_key`(`dmmApiKey`),
    UNIQUE INDEX `ResellerMembership_resellerId_externalId_key`(`resellerId`, `externalId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ResellerMembershipEvent` (
    `id` INTEGER UNSIGNED NOT NULL AUTO_INCREMENT,
    `resellerId` VARCHAR(48) NOT NULL,
    `action` ENUM('create', 'renew', 'revoke', 'credit') NOT NULL,
    `reference` VARCHAR(128) COLLATE utf8mb4_bin NULL,
    `memberId` CHAR(16) NULL,
    `externalId` VARCHAR(128) COLLATE utf8mb4_bin NULL,
    `delta` INTEGER NOT NULL,
    `balanceAfter` INTEGER UNSIGNED NOT NULL,
    `expiresAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `ResellerMembershipEvent_resellerId_action_reference_key`(`resellerId`, `action`, `reference`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
