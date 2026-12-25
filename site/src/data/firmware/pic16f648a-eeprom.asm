        #include <p16f648a.inc>
        __CONFIG 0x3F38
        org 0

        clrf    PORTB
        banksel TRISB
        movlw   b'10111101'    ; RB6 and RB1 are outputs
        movwf   TRISB
        movlw   0xFF           ; Last data EEPROM byte
        movwf   EEADR
        bsf     EECON1,RD
        movf    EEDATA,w
        banksel PORTB
resume  movwf   PORTB
        sleep
        goto    $-1
        org     0x2100         ; EEPROM byte 0 in the HEX file
        de      0x02
        org     0x21FF         ; EEPROM byte 255
        de      0x42
        end
