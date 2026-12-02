/*
 * Tệp sinh tự động bởi `scripts/generate-inline-icons.mjs` - không sửa tay.
 */

const INLINE_ICON_CSS_VARS: Record<string, string> = {
  "/accept.png": "var(--puc-icon-accept)",
  "/approval.png": "var(--puc-icon-approval)",
  "/bell.png": "var(--puc-icon-bell)",
  "/call.png": "var(--puc-icon-call)",
  "/changes.png": "var(--puc-icon-changes)",
  "/check-mark.png": "var(--puc-icon-check-mark)",
  "/confirm.png": "var(--puc-icon-confirm)",
  "/diary.png": "var(--puc-icon-diary)",
  "/down-arrow.png": "var(--puc-icon-down-arrow)",
  "/edit.png": "var(--puc-icon-edit)",
  "/education.png": "var(--puc-icon-education)",
  "/expand.png": "var(--puc-icon-expand)",
  "/face-id.png": "var(--puc-icon-face-id)",
  "/flowerTakeCare.png": "var(--puc-icon-flower-take-care)",
  "/folder.png": "var(--puc-icon-folder)",
  "/gardening-tools.png": "var(--puc-icon-gardening-tools)",
  "/gear.png": "var(--puc-icon-gear)",
  "/group.png": "var(--puc-icon-group)",
  "/growth.png": "var(--puc-icon-growth)",
  "/harvest.png": "var(--puc-icon-harvest)",
  "/harvesting.png": "var(--puc-icon-harvesting)",
  "/headset.png": "var(--puc-icon-headset)",
  "/home.png": "var(--puc-icon-home)",
  "/icons/alert-triangle.svg": "var(--puc-icon-icons-alert-triangle)",
  "/icons/arrow-left.svg": "var(--puc-icon-icons-arrow-left)",
  "/icons/arrow-up-right.svg": "var(--puc-icon-icons-arrow-up-right)",
  "/icons/calendar.svg": "var(--puc-icon-icons-calendar)",
  "/icons/check-white.svg": "var(--puc-icon-icons-check-white)",
  "/icons/check.svg": "var(--puc-icon-icons-check)",
  "/icons/chevron-down-forest.svg": "var(--puc-icon-icons-chevron-down-forest)",
  "/icons/chevron-down-ink.svg": "var(--puc-icon-icons-chevron-down-ink)",
  "/icons/chevron-down.svg": "var(--puc-icon-icons-chevron-down)",
  "/icons/chevron-up.svg": "var(--puc-icon-icons-chevron-up)",
  "/icons/compass.svg": "var(--puc-icon-icons-compass)",
  "/icons/download.svg": "var(--puc-icon-icons-download)",
  "/icons/external-link.svg": "var(--puc-icon-icons-external-link)",
  "/icons/flask.svg": "var(--puc-icon-icons-flask)",
  "/icons/globe.svg": "var(--puc-icon-icons-globe)",
  "/icons/graduation-cap.svg": "var(--puc-icon-icons-graduation-cap)",
  "/icons/lock.svg": "var(--puc-icon-icons-lock)",
  "/icons/mail.svg": "var(--puc-icon-icons-mail)",
  "/icons/microscope.svg": "var(--puc-icon-icons-microscope)",
  "/icons/navigation.svg": "var(--puc-icon-icons-navigation)",
  "/icons/printer.svg": "var(--puc-icon-icons-printer)",
  "/icons/qr-code.svg": "var(--puc-icon-icons-qr-code)",
  "/icons/search-dark.svg": "var(--puc-icon-icons-search-dark)",
  "/icons/search-muted.svg": "var(--puc-icon-icons-search-muted)",
  "/icons/send.svg": "var(--puc-icon-icons-send)",
  "/icons/shield-alert.svg": "var(--puc-icon-icons-shield-alert)",
  "/icons/shield-check.svg": "var(--puc-icon-icons-shield-check)",
  "/id-card.png": "var(--puc-icon-id-card)",
  "/key.png": "var(--puc-icon-key)",
  "/land.png": "var(--puc-icon-land)",
  "/lawnmower.png": "var(--puc-icon-lawnmower)",
  "/leader.png": "var(--puc-icon-leader)",
  "/location-pin.png": "var(--puc-icon-location-pin)",
  "/logout.png": "var(--puc-icon-logout)",
  "/map-pin.png": "var(--puc-icon-map-pin)",
  "/map.png": "var(--puc-icon-map)",
  "/menu.png": "var(--puc-icon-menu)",
  "/minimize.png": "var(--puc-icon-minimize)",
  "/nectar.png": "var(--puc-icon-nectar)",
  "/newspaper.png": "var(--puc-icon-newspaper)",
  "/note.png": "var(--puc-icon-note)",
  "/npk.png": "var(--puc-icon-npk)",
  "/package.png": "var(--puc-icon-package)",
  "/packaging.png": "var(--puc-icon-packaging)",
  "/pest-control.png": "var(--puc-icon-pest-control)",
  "/photo-camera.png": "var(--puc-icon-photo-camera)",
  "/placeholder.png": "var(--puc-icon-placeholder)",
  "/pruning-shears.png": "var(--puc-icon-pruning-shears)",
  "/qr-code.png": "var(--puc-icon-qr-code)",
  "/report.png": "var(--puc-icon-report)",
  "/scale.png": "var(--puc-icon-scale)",
  "/search.png": "var(--puc-icon-search)",
  "/signal.png": "var(--puc-icon-signal)",
  "/sort.png": "var(--puc-icon-sort)",
  "/trifold.png": "var(--puc-icon-trifold)",
  "/update.png": "var(--puc-icon-update)",
  "/warning.png": "var(--puc-icon-warning)",
  "/watering-can.png": "var(--puc-icon-watering-can)",
};

const INLINE_IMG_DATA_URIS: Record<string, string> = {
  "/check-mark.png": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEgAAABICAMAAABiM0N1AAAAQlBMVEVMaXEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACxDQDWAAAAFXRSTlMA+rTy5yyS/AMLFc/ZaVs7dZ5IQ8dy4u8YAAAACXBIWXMAABc8AAAXPAFRPr84AAADHUlEQVRYw62YCZKlIAxA2UHcW7n/VScQVFRU/hRW9S9a4BlCNiAk+xgDP3bsFWsF15qLlql+tFtP6QNjjeyZoO70UMF6aUJ3KcYOjIepWmuEQCNgORtsGQpEt1OHkJ2xtzysm2zBAg1pJuGnnBFH2/+KqfkQCj60tBGDSwHFdPBEdVEdUe3yKhSIo3Qc7fXRzv0ibXjk0s8tjx3wDa1ehDJErlEa+Pg6yebc38hppRGl3SqfSIb8CUdxFJ9HE5ZqcAVbw4wzx29RJ/7yJEMG6nCInmXW9MIbOWv8nKNDjmRIrz3HC708G7B/v6ACYHh/J4E8sdd5NZrXnW2Ui9+8yQT6CRusnRg+rQ36BxG04OhFT7BfoQc4ssT+n8c3K77vZJlLAqnDGWtzeq0c/YVzkKhTxxTwC3QpXswJJI5OuByTmhbFHIj5JWgNOKtt9jfTTcgyUlTItM2zwp3IBTHLJCtxwqYCaff3m0DB+HBmFMl69Ws3l8finikbAjuZw9TOHjor3jFwEAaq6Twp7hzukiHsF4GQQykuZxOJ+X/QHOhYlhpQHpirEDTSaICE9D4AubVQvSZw4G+zOe9b1PXQYqE1lflqs3HUYYM0rA2NqEzVd87uKGBKIy01xhPn4l6gYlRRwZ7lObhvXkkqgNLga37g+FAfQCpa0REKTB71wPEhKFoSLjHRtZUmlxvyHK9tVDIRUelmk1TwdbznhsjR11hj4rYLwt3mdVushIg+XkebvDy7zztO9BnkdU8vpMd1JSCdA11keufsoMvSwFD1mfTB2Zd2VfbfhfTBOZR92f4r6UueY/vvBpmSvjiJQd5c5Ez64CQucnfalGQe7JDcnTYTRg5Sx2IN95w79zCSC2wH6YuTBLZsqN1In/IkoTYf/HfSZ01wBP98OtpJr5w0HT0lyEDymfBNnjRBPqbsKNM7J0nZz0UEDFPstfY6FREvZY15TgXZsua50NpOIuTVGLdCq2LpV6sYrVge1yrY6x0hKh5qah2z6h386h1F6x2O6x3X610g1LvSqHfJUu/ap+JFVL2rsYqXdf93ffgPsbRsvQslWbAAAAAASUVORK5CYII=",
  "/close.png": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEgAAABICAMAAABiM0N1AAAAZlBMVEVMaXHi4uLs7Ozu7u7s7Ozi4uLr6+vf39/l5eXh4eHo6Ojr6+vu7u7s7Ozh4eHv7+/p6ens7Ozm5uYAAADp6enk5OT29vby8vIDAwPt7e1RUVFKSkoaGhre3t5FRUVoaGhycnJEREQd6Z1sAAAAEnRSTlMAJqfsvxZKAfwE5NN0sSF9X5fyTDl0AAAACXBIWXMAAA7DAAAOwwHHb6hkAAACjUlEQVRYw+WY3ZqjIAyGUalK7S8GGMd2OnP/N7mhra0gMPhsTvbZHFkqrx8JJABj/7E1d/tLhhCiWTyupzw6ig2acJrWmO0iDvWx5N0WrePlsT4Iy1rpF8aKHa8Grc0wAAyDwaeK74rHf/kYUe9BG2itSaXk/QGMrva1yEVZR9TcGOyspGMKocbwOs9X+LmiNEb5lImljCmLDFH4xqnS+Omota2uTr+S0DtnDQnMHQX6jJ5KczZchwflDlDzTYqEnE63MsNa3SVIlmOyOEgycRL6h+tMjtXEmwipYed8jvXTOQwS7LSCc9d0YiKkp6hgHQiqIqCpYeU6QVZSuQQJVht/aS3mk9+iTB0YHHcjrxSA23HZ0hr+qyAF5no1UqVaQpIatncEKVC3y+UbJXgt0iG1Zu96CUPWOm8oc+s/PvrPYSLhsL5sy7cjHDOeGzjBdtoVdL1gtzfpyfnoL1dwJOmdM7bGc/UD1PcT6cGxv30QuruZcw4VeF682Y5P0sTp/aHhF6rDjGRj5k5GdO3XiyQBxukHuGFDSfO4CXb0Z/VMBGr6mcnzZ/dxBgotjznpM8rxlonva58U57jexozWDcsFq16uiXNkO3TvOoApdhsAvTXFOQjabhwQBLPgpAlFYfCC1QVWgvpcENHQiJxNFn66CZleIuMwjJlLJLloRwzoe9HK5KJNpZER7mlkIt2SaSSR2EZ4JrYxJ7HFU+0Ir1Q75qXacPIfYZb8Lckb2iL5R8rRTc7LkbQtCpLlKFAg5aJAypwCSVayCTcRVNsauo0W2dZv7WZURjej67fHIr7Rptmw0x0h6A41dMcsuoMf3VGU7nD8ENUQHNcJLxAIrzQIL1kIr30oL6L+bfsDKWvTZZWnH14AAAAASUVORK5CYII=",
  "/icons/google.svg": "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' width='24' height='24'%3E%3Cpath fill='%234285F4' d='M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82Z' /%3E%3Cpath fill='%2334A853' d='M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24Z' /%3E%3Cpath fill='%23FBBC05' d='M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.13-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09Z' /%3E%3Cpath fill='%23EA4335' d='M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96Z' /%3E%3C/svg%3E",
  "/location-pin.png": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEgAAABICAMAAABiM0N1AAAASFBMVEVMaXEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABDUxJrAAAAF3RSTlMAr7wiS4DzAv78O+dZFWjFngjbL5F1zzGsipAAAAAJcEhZcwAAF9wAABfcARkEV1YAAAQPSURBVFjDpVcJkoQgDARUwBtP/v/TJQEFHFBnh9qtUYhN0jkIhGSGMP9TM6hx5nXN51ENzeSmvxkCUNa51sGo5xWwvoESgkzdDih1XUsc5gFe926C1ffqdLOGbxEHtJHHm56710oJUlDQRaISuuZty+2TnaLFOyRBytZ8A3+6pVu59GYs5UZb7abb8g2SIJuxCuQ57fpwpe8oRyiptzdIKwrrmjZIu6XW/TYUl2q9PutTwY61nkvy4R54L2ezaDSu7nUCu1BO9Ukvm7le2Z1urTM8Q9jAfjkxMw06G6FbxgtQ/EFvtB6ML25E1CeOcOMTSeW1LlGABgIeIIAShKJg1jgxAo+zD1zzsViGVal1WISHEkCBYXIUGYU63KfzOER0oysA9diJYOEqGgMxCDUWiBfMZ6vULFD1KhvhLBz0PQ13OXcARTmGdErNlwQS+sLYHcaUTQdrGr4E9I4wlY4TXBrckrGrRR44q7quYhxf2uJcHqJto2AEWe55sC7eG/vW7C40Tv6ceDKIvEcFafBD1ruIJD3DieakCQ34DCVMVygPwge5SYPe09vPMKNOASw3WwJIhRSRHqtkECgYO4alnoQkpdKEgkOdqsYyzMu4QmJGN4dECcFCE2QzADrFcHsaZS9sdSoJJEoIyUyiLYfYEDIWsjIcEksm3QBIy2+AoE6m8naMTCtzppWRaWOOo1Ns4WEg+1DnS0Q2S1fHwP3TfMkll4vz9OB+J+cDEo8l3pDjXCMND48hx1iVAOrCCoOGmO/a5jgcmxaQg6xll4g9geIQPCo8rwojKoqKX86FKDyjYVnxK9Noy1HLlGK2rdDjRIKk9ozFKtEoC41xOxZIV9igRO6FX90+4oNEbmDBRA+Vwg899sF3LHLytWbXYRk2/Z9hRiKY+eHVFCxdhSOkjzJszKt2DpbxvSqiBVfgRa4TMTxMl+Z2KbuuXC7t7LSny9pZhuUlNJJHtg06GRb4lN/YR08U9xCeakrETRMh9WOriQl710S4k4E+A9HwxMm1EY8qHQp1N2LWGexJI/bh3kxnM9y3fsNNTxNvFh9D12FPSvZkvgTzV3JD5ApEykciKTa/Tb7RbLCBfnLtURnHLJPTGFXKRyqrXPRXz+4I+NaZxh6vBvo5QM7iLcOOJlwDj8l0qc5cbJJ0Hp369vIyKmiapoMg+v5Oi33olSYgqL4c5M9lAr9Y4iZiae+vIHkn73149vf78x0sRxML4nJiXxEU+jm8kx13uVRU3CM5QtajHVoTtL0kvMZCgJRY0p4usjdJB3m+wUm02efhe5yj1zJjIGSQ7vL9D5yzhBk9BnvVX/+HA0NZZixbivx7CIfkcAT5YSjL00/6WKWU9ZcS5FckbIPXn3GgznH+opL9AQQ0V9sBmxNDAAAAAElFTkSuQmCC",
  "/note.png": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEgAAABICAMAAABiM0N1AAAAOVBMVEUAAAAAAAAAAAAAAAAAAAAAAAAAAABMaXEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABlVggfAAAAEnRSTlP8E23i2LIKAAOeqXyJYDvrTyHqHcU2AAAACXBIWXMAAAsTAAALEwEAmpwYAAACo0lEQVRYw+WY2ZKrIBCGmx1F3N7/YQ+7aNShKe9OVyoZTfjmR3oDUM60InbksKMN+GiJG+4MPEZStncbo9KjwMsRjg3QQwnDhBflFDlOoECHhWGe5BU5jr/um1gcKrwi6i/ci4sBbYLvcTRVQHigLlaqDpN2CZI4ARs5s9JdpuZIsjC4d/cZnQFvWtkAGIBHZarb4rPhEJ6V6BXkJYVVj56wDwWk2wH5cyjuU4OUbDT1DpKGN5qRLyCtplYPh33KY+4USd4ccTuXL1PTGJB+m5ptD1f7NjWl1lE02bj+tfx4h7wHIcL1v1W0DmOTDa+r9p0ffeXZH4bIV9Gv5MQabZJ/ZUjSZPJPh/wsZ3/lkOo+ENAg/TQDtKLN0trW46FqBCi1BLW3CFKU3U/0QZG4evZu0leE3Ot6KEfs4tn5K20YE3TTv6yHqY0/IeKDXMe2znXD0ywvrAfQxi8hNR0dR2w4+LCSejGfVk3OJ9vUSWnsoZmrRVr1eHZsy6rOuixBs2fnH2+QMendHC6MijXNS1uWhmQSDpQzHrXjciFhQWvOimQdoCaF/wE7a00jJCiJPZGpNbnn572YNuej2LtuIeIyiSbS5Kpc68MOvp0a+wsp/qAZNFcN+VWTV9k8NRk3P9MdKWxFG0FpleGR1A6a4ZXUPLWSSh5I7eXolzSl3BdIiLr2rglTIC8kf3loQlXaE6lw/I1V4Up2TSp/ps0xrvYfJEOr7OuDFrkVzaSS5IwJQSjQm+ODlKYYY2fBb9cLaQ+hJ1PsYA8Qzpp8aotnK0vPkUa1djrmS/+McIcs03aeHR9EWkTcsU9eFn1yIvdiG/YgKsV6IEGqu+Eu7mgMqnJGc1sBoYJjD+tgLhV2zYMWG0/9MMeHzFbdA6Fi2RdhNn/vH755urQ2mPVRAAAAAElFTkSuQmCC",
  "/placeholder.png": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEgAAABICAMAAABiM0N1AAAAS1BMVEVMaXEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAxVY0NAAAAGHRSTlMAQivlAfnw/QMCy30YJNuMrw5QbV+cNb2FbwuJAAAACXBIWXMAAA7EAAAOxAGVKw4bAAAE1ElEQVRYw6VY2aKrMAhETczivuf/v/QCSWxsXdpzeejpqXGEYSBEgE8ziQn/kxZQz4stlSpsNw5gNDybOYLih9BQd4XbrZ0G+AJJ5+tuucE7hIEZYZSUCo0+nc2+QFqc2p+tlhrD0guj0P/8IaWT0wOSgcypxFwxgu4deSG3asyyubOKVrjqHknDmDpEHnQd/+3XuGS0/MO9Tx5IFd5KD0XuTMQ5m4CBoF25HvPiI9LCmwcq8oZt3fAOCkthgDo4QF8qJMr1IMSDR0V0Wk8lOUhhYO6auevmGiWhKSPKfaROQL700SwBoU5YjxoyzJDb8D/QnaS7i0kgZt06ckm/4WibMOyBRHAwI4fo0Zi7IKKOhF0hUNG8qRfyEpmQu7lW70B0gx38F0+8ckgYNCVeGI8uEdDRoy4+yQBqyC24vi7w97LfyEFLQWx4oToDUl0VbY6RoVlcP0VVjED5cmUORLd/widQEvArq4aAZlw/UYiY+BqXSuKsuwTKQUdLLkagGf+2NcAqnZPr7hEmVpsop0+PkoQSRx3ehwBYJnnG6kAtAXG01IOI/YpTcwnkI9hwmaEb2TwwkY9s2b6b11owGag1Lsv8FIhIlkQuKVOSkijCQL5PtSotdhu8W7Pe0V9xEho+mdNsYGSNKNeuJMieFUXioz9uQ+yhD13BnNbe4hVJpbYUZdl2VGxeeUWh9m4DUFuSrJpAnBcxNTrOG24EQ94MBOOpK/Ma+9zWEncKGqw+ZGG86FJch96luBEIn+aoImFm4op0guRf93JS0N4OBWOFeElNLDqua6D42vy6awaXsNBFEq7yagxdnjkitPGu+3Km02oI0GV+BCI5ZKcJO6g7eVpotLHyX0DqASjmOiifpak8/b8BhaaG/Ra1RMXR0j27gz8ACW6zzC5CDRt973bKjkD6NX+cBtdwiVLj9JhW70m8JNuIU32T+t1iatrpXJt0ih0IL8xN/rLhLE7qkLTctmGP1em0QLUMVHZlYnKrz1QVkbCPuPKgOy99BEq2D7+F2AukWfrhpjjUk+fPlcBbcmryEmmlKcT1TXoVx4Xe1+Jcqje7RtJjV2W0YX9orMevdZg8yPIma90lks+nOeKspd8N3lKE5cB5OUeitmGOUh1s7HuHYZjGj1ukk03mIPPDte+RuMMk9ftXJOMnC7leLPRIzPhtLQNnXt6Mt4lP4jYwEjt1l5slAWm4QQp7Z9Hc+R2juxulDc4VMfMPSDg9wNP8296HH2r6OiGBInkffWCg5QHmbLgP01jHE7L5QrTybEQx+6NOpsgLLt0pl00WzDr5dEbyT9yY7o9jWDJKPyYtofttjvPb7suyR46i4N4rGwf1xKHyKfs+CmKzfcsvA5XhPNfOzw756UV9jCr+6KBrtuELf7j9tR8JFgwUS0d84c/etqbjphGB/IETvjKepw4cCW4d0k3f9OHT4THFOTuD3s8y1h1bkuBZTanTCnxyKFXuC0fADw5xyqze38sEf7gjiJ8d6mt+J5DiVKB/wAHNBzXU8LLicIZnuxjXjzhxHsKyktvIR5rqm1crp6U2tXTKo7c9bVX/0Z+Q/7GX4d1Isak/8LNHB5B3Bb9/cH+NK0Ch7urJ+pHvP3D86yDQWU9n5z/GldQX1nhTFfRS7Q7nH83QZ6wAsvUiAAAAAElFTkSuQmCC",
  "/video.png": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEgAAABICAMAAABiM0N1AAAARVBMVEUAAAAAAAAAAAAAAAAAAAAAAAAAAABMaXEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAdZGdDAAAAFnRSTlP9+xGyAwwCAAHnJ/JGlWrQOH/dxFcHJadQyAAAAAlwSFlzAAAOxAAADsQBlSsOGwAAA1dJREFUWMPVmNmCqyAMQEGRoFTqVv7/U28SrFuxgp2Xm+k8lMoxCSGECCBRBhpXDtZniR1K14DRjBD4bxQ0rfXCZ4vwtm1IDQYh0iFGShEkPHKQ6CDN8daBNgQyBlrE8GB4OvbqqLo4C6f51iBDgEYOMvAjbI1icRK+Z6h3wiSxHySXEsq3CBEKXPg29F2BUjU1vV92qthK6SXie9gNdv0Q5jpQAhpLtvu2AsMLCJMnlcb5O4uGgLcdaFjFQNXyZNugaS2/Cz2mtCFRPEL6KrMI43HGswK9juIUtEfww4IUCrOW17xGJk2o3SIrfqsShNeSSoI85IdibwdZ6+tmMymOp/FiIE2cQC9KdOL2V7KD5oyvmJuavU4KeiKUYqCI7o4/Lm66wNNwh0Hgn4K2hi12v9FqPHkJTtyk9rYxgqOvPoBQvy7mJsYf3ISjNcVLHAQcpvhXYghc4gPIB5A6yAtKJvXw2g6GqBmVWQehIJB/gw4aBTtogz+266BnN/Xr4KxR+Njp8Sldz1tl2I9OvKGk6/ZD/jKbHfNH+C5iOY7zSkzm9HQ9eAVKFn+i5D1hkCx/Evlt+ZNlt/yRgEyXi4C8rdF/AjJ/A8KDWOs/ABlQleFj/TcQZrGxLjGFqd9AePxQXrV9cWHfFQhPHypQpK+d+opKAVFiw7wxdnigml9BVGuIb65KBNFpLMlV1Zl9iSBpiUPVwWQgal8SCE/ibgwF3qmrUkGgpyFUmF62RcRV6SCoerKPUNa9PlyVDDJYlTWl8MG+YQJj7oGAPfMgV3FUYSiYmyAu8JTjxynUm2NBmg7C6kTBq53jqj/URzkgso4CgUHuPkgHf/uw9ardwxkg/Y4AroPd66azMQQPMXlz+YNzNrvkbmQXrZzjeph0JIWngtyyPU4ySWo+ClaF3KZ/SWxfU0hehhQh/5vfUq28PJESQJbvy7TblUk4jsTJSWu49H8+vmMu7yJ86+nLSEY8BcWuWWtRY/R1NTJfs2IXv3fuUOq6PloufpGraJYsV9HPy3Fm5fe+HH9c1/M463X9o4GQIbsGwrGlkVnRri2NXZOlypJDk2Vt+0hbZ4mV27bP0ogSMvvKNc+aG1Fra0yKTJG71tjfNetCkY/tw6fNYgn73LQP/wFm47vaICzUmAAAAABJRU5ErkJggg==",
};

function normalizePublicIconPath(src: string): string {
  const qIdx = src.indexOf("?");
  const hIdx = src.indexOf("#");
  const cutIdx = qIdx === -1 ? hIdx : hIdx === -1 ? qIdx : Math.min(qIdx, hIdx);
  return cutIdx === -1 ? src : src.slice(0, cutIdx);
}

/**
 * Chuyển đường dẫn icon trong `public/` sang biến CSS `var(--puc-icon-...)` dùng cho `mask-image` / `background-image`.
 */
export function resolveInlineIconCssVar(src: string): string {
  if (!src) return "none";
  const clean = normalizePublicIconPath(src);
  return INLINE_ICON_CSS_VARS[clean] ?? `url(${JSON.stringify(src)})`;
}

/**
 * Chuyển đường dẫn icon trong `public/` sang chuỗi Data URI đã nén tối ưu dùng cho thẻ `<img src={...} />`.
 */
export function resolveInlineIconSrc(src: string): string {
  if (!src) return src;
  const clean = normalizePublicIconPath(src);
  return INLINE_IMG_DATA_URIS[clean] ?? src;
}
