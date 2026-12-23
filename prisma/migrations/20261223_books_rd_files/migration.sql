-- Apply before deploying Books. Each RAR header is validated again at download time.
CREATE TABLE `BookRdFile` (
    `btih` CHAR(40) NOT NULL,
    `path` VARBINARY(1024) NOT NULL,
    `headerOffset` BIGINT NULL,
    PRIMARY KEY (`btih`, `path`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
